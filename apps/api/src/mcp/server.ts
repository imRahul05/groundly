import { McpServer, type ServerContext } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { MODEL_CATALOG, isKnownModelId, type TraceStep } from '@groundly/shared';
import {
  askAsCaller,
  askInputSchema,
  listCallerDocuments,
  MAX_QUESTION_CHARS,
  searchAsCaller,
  searchInputSchema,
  toPublicAnswer,
  type PublicAnswer,
  type PublicCitation,
} from '../access/service.js';
import type { Caller } from '../access/caller.js';
import { createQuietSink } from '../answer/other-sinks.js';
import { toClientErrorMessage, UserFacingError } from '../lib/errors.js';

const SERVER_INSTRUCTIONS =
  'Groundly answers questions from the documents its user uploaded, with citations to the exact page. ' +
  'Use list_documents to see what is there, search_documents for raw passages, and ask_documents ' +
  'for a written answer. Quote Groundly citations as given; do not add facts the passages do not support.';

const documentIdsField = z
  .array(z.string().uuid())
  .max(500)
  .optional()
  .describe('Limit to these document ids (from list_documents). Leave out to use every document.');

const catalogModelIds = MODEL_CATALOG.map((m) => m.id).join(', ');

type ToolResult = {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

function errorResult(error: unknown, fallback: string): ToolResult {
  if (!(error instanceof UserFacingError)) {
    console.error('[api] MCP tool failed:', error);
  }
  return {
    content: [{ type: 'text', text: toClientErrorMessage(error, fallback) }],
    isError: true,
  };
}

function formatPassages(passages: PublicCitation[]): string {
  if (passages.length === 0) {
    return 'No matching passages were found in the documents.';
  }
  return passages
    .map((p) => {
      const where = [p.documentTitle, p.pageNumber ? `page ${p.pageNumber}` : null, p.sectionPath]
        .filter(Boolean)
        .join(', ');
      return `[${p.index}] ${where}\n${p.text}`;
    })
    .join('\n\n');
}

function formatAnswer(answer: PublicAnswer): string {
  const sources =
    answer.citations.length > 0
      ? `\n\nSources:\n${answer.citations
          .map(
            (c) =>
              `[${c.index}] ${c.documentTitle}${c.pageNumber ? `, page ${c.pageNumber}` : ''}`
          )
          .join('\n')}`
      : '';
  return `${answer.answer}${sources}\n\nConfidence: ${answer.confidence}`;
}

/** Reports engine steps as MCP progress when the client asked for progress. */
function progressReporter(ctx: ServerContext): ((step: TraceStep) => void) | undefined {
  const token = ctx.mcpReq._meta?.progressToken;
  if (token === undefined) {
    return undefined;
  }
  let progress = 0;
  return (step) => {
    if (step.status !== 'done') {
      return;
    }
    progress += 1;
    void ctx.mcpReq
      .notify({
        method: 'notifications/progress',
        params: { progressToken: token, progress, message: step.label },
      })
      .catch(() => undefined);
  };
}

/** One MCP server per request, bound to the caller that request authenticated as. */
export function createGroundlyMcpServer(caller: Caller): McpServer {
  const server = new McpServer(
    { name: 'groundly', title: 'Groundly', version: '1.0.0' },
    { instructions: SERVER_INSTRUCTIONS }
  );

  if (caller.scopes.has('read')) {
    server.registerTool(
      'list_documents',
      {
        title: 'List documents',
        description:
          'Lists the documents this Groundly key can use, with their ids, titles and processing status.',
        inputSchema: z.object({}),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async () => {
        try {
          const documents = await listCallerDocuments(caller);
          const text =
            documents.length === 0
              ? 'There are no documents yet.'
              : documents
                  .map((d) => `${d.id}  ${d.title}  (${d.status}${d.pageCount ? `, ${d.pageCount} pages` : ''})`)
                  .join('\n');
          return { content: [{ type: 'text', text }], structuredContent: { documents } };
        } catch (error) {
          return errorResult(error, 'Could not list the documents.');
        }
      }
    );

    server.registerTool(
      'search_documents',
      {
        title: 'Search documents',
        description:
          'Finds the passages in the documents that best match a query, with document, page and section. Writes no answer.',
        inputSchema: z.object({
          query: z.string().min(1).max(2_000).describe('What to look for.'),
          documentIds: documentIdsField,
          limit: z.number().int().min(1).max(20).optional().describe('How many passages, 1 to 20 (default 8).'),
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async (args, ctx) => {
        const parsed = searchInputSchema.safeParse(args);
        if (!parsed.success) {
          return errorResult(new UserFacingError(parsed.error.issues[0]?.message ?? 'Invalid input'), '');
        }
        try {
          const result = await searchAsCaller(caller, parsed.data, ctx.mcpReq.signal);
          return {
            content: [{ type: 'text', text: formatPassages(result.passages) }],
            structuredContent: result,
          };
        } catch (error) {
          return errorResult(error, 'The search failed. Please try again.');
        }
      }
    );
  }

  if (caller.scopes.has('ask')) {
    server.registerTool(
      'ask_documents',
      {
        title: 'Ask documents',
        description:
          'Answers a question using only the documents, with numbered citations to document and page, ' +
          'a confidence level and a citation check. The answer is saved to the user\'s Groundly chat history.',
        inputSchema: z.object({
          question: z.string().min(1).max(MAX_QUESTION_CHARS).describe('The question to answer.'),
          documentIds: documentIdsField,
          conversationId: z
            .string()
            .uuid()
            .optional()
            .describe('Continue an earlier Groundly conversation (id from a previous answer).'),
          modelId: z
            .string()
            .refine(isKnownModelId, { message: 'Unknown model id' })
            .optional()
            .describe(
              `Model to answer with. Leave out for the default. One of ${catalogModelIds}, or provider:model for another provider, such as nvidia:nvidia/nemotron-3-super-120b-a12b or deepseek:deepseek-v4-flash.`
            ),
        }),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      async (args, ctx) => {
        const parsed = askInputSchema.safeParse(args);
        if (!parsed.success) {
          return errorResult(new UserFacingError(parsed.error.issues[0]?.message ?? 'Invalid input'), '');
        }
        try {
          const result = await askAsCaller(
            caller,
            parsed.data,
            createQuietSink(progressReporter(ctx)),
            ctx.mcpReq.signal
          );
          const answer = toPublicAnswer(result);
          return {
            content: [{ type: 'text', text: formatAnswer(answer) }],
            structuredContent: { ...answer },
          };
        } catch (error) {
          return errorResult(error, 'Something went wrong while generating the answer. Please try again.');
        }
      }
    );
  }

  return server;
}
