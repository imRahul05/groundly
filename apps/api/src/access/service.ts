import crypto from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import {
  DEFAULT_CHAT_MODEL_ID,
  DEFAULT_REASONING_EFFORT,
  MODEL_CATALOG,
  reasoningEffortSchema,
  type CitationItem,
  type CitationVerification,
  type ConfidenceLevel,
} from '@groundly/shared';
import { withTenantDb } from '../db/client.js';
import { documents, documentVersions } from '../db/schema.js';
import { answerQuestion } from '../answer/engine.js';
import type { AnswerResult, AnswerSink } from '../answer/sink.js';
import { startTurn } from '../chat/start-turn.js';
import { retrieveGroundedContext } from '../services/rag.js';
import { UserFacingError } from '../lib/errors.js';
import { requireScope, resolveDocumentScope, type Caller } from './caller.js';

/** Longest question accepted, the same limit as the web chat. */
export const MAX_QUESTION_CHARS = 16_000;
const MAX_SEARCH_RESULTS = 20;

const modelIdSchema = z
  .string()
  .refine((id) => MODEL_CATALOG.some((m) => m.id === id), {
    message: 'Unknown model id',
  });

export const askInputSchema = z.object({
  question: z.string().trim().min(1).max(MAX_QUESTION_CHARS),
  documentIds: z.array(z.string().uuid()).max(500).optional(),
  conversationId: z.string().uuid().optional(),
  modelId: modelIdSchema.default(DEFAULT_CHAT_MODEL_ID),
  reasoningEffort: reasoningEffortSchema.default(DEFAULT_REASONING_EFFORT),
});
export type AskInput = z.infer<typeof askInputSchema>;

export const searchInputSchema = z.object({
  query: z.string().trim().min(1).max(2_000),
  documentIds: z.array(z.string().uuid()).max(500).optional(),
  limit: z.number().int().min(1).max(MAX_SEARCH_RESULTS).default(8),
});
export type SearchInput = z.infer<typeof searchInputSchema>;

/** A source passage as other apps see it. */
export interface PublicCitation {
  index: number;
  documentId: string;
  documentTitle: string;
  versionNumber: number;
  pageNumber: number;
  sectionPath: string;
  excerpt: string;
  text: string;
}

export interface PublicAnswer {
  id: string;
  conversationId: string;
  answer: string;
  citations: PublicCitation[];
  /** high, medium, low or abstained; null for a reply that needed no documents. */
  confidence: ConfidenceLevel | null;
  verification: CitationVerification | null;
  usage: {
    modelId: string;
    totalTokens: number;
    costUsd: number | null;
    /** Tokens taken from the free allowance; null when the user's own key paid. */
    freeTokens: number | null;
  };
}

export interface PublicDocument {
  id: string;
  title: string;
  filename: string;
  mimeType: string;
  status: string;
  pageCount: number;
  versionNumber: number | null;
  updatedAt: string;
}

export function toPublicCitation(item: CitationItem): PublicCitation {
  return {
    index: item.index,
    documentId: item.documentId,
    documentTitle: item.documentTitle,
    versionNumber: item.versionNumber,
    pageNumber: item.pageNumber,
    sectionPath: item.sectionPath,
    excerpt: item.excerpt,
    text: item.content,
  };
}

export function toPublicAnswer(result: AnswerResult): PublicAnswer {
  return {
    id: result.assistantMessageId,
    conversationId: result.conversationId,
    answer: result.text,
    citations: result.citations.map(toPublicCitation),
    confidence: result.confidence,
    verification: result.verification,
    usage: {
      modelId: result.usage.modelId,
      totalTokens: result.usage.totalTokens,
      costUsd: result.usage.costUsd ?? null,
      freeTokens: result.usage.freeTokens ?? null,
    },
  };
}

/** The caller's documents, newest first; only those its key may use. */
export async function listCallerDocuments(caller: Caller): Promise<PublicDocument[]> {
  requireScope(caller, 'read');
  const { userId } = caller;
  const allowed = caller.documentIds;
  if (allowed && allowed.length === 0) {
    return [];
  }
  return withTenantDb(userId, async (tx) => {
    const docs = await tx
      .select()
      .from(documents)
      .where(
        allowed
          ? and(eq(documents.userId, userId), inArray(documents.id, [...allowed]))
          : eq(documents.userId, userId)
      )
      .orderBy(desc(documents.updatedAt));
    if (docs.length === 0) {
      return [];
    }
    const versions = await tx
      .select({
        documentId: documentVersions.documentId,
        versionNumber: documentVersions.versionNumber,
        status: documentVersions.status,
        pageCount: documentVersions.pageCount,
        isActive: documentVersions.isActive,
      })
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.userId, userId),
          inArray(
            documentVersions.documentId,
            docs.map((d) => d.id)
          )
        )
      )
      .orderBy(desc(documentVersions.versionNumber));

    return docs.map((doc) => {
      const own = versions.filter((v) => v.documentId === doc.id);
      const active = own.find((v) => v.isActive) ?? null;
      const latest = own[0] ?? null;
      const shown = active ?? latest;
      return {
        id: doc.id,
        title: doc.title,
        filename: doc.canonicalFilename,
        mimeType: doc.mimeType,
        status: shown?.status ?? 'queued',
        pageCount: shown?.pageCount ?? 0,
        versionNumber: active?.versionNumber ?? null,
        updatedAt: doc.updatedAt.toISOString(),
      };
    });
  });
}

/** The passages that best match a query, without writing an answer. */
export async function searchAsCaller(
  caller: Caller,
  input: SearchInput,
  signal?: AbortSignal
): Promise<{ passages: PublicCitation[]; activeDocumentCount: number }> {
  requireScope(caller, 'read');
  const documentIds = resolveDocumentScope(caller, input.documentIds);
  if (documentIds && documentIds.length === 0) {
    return { passages: [], activeDocumentCount: 0 };
  }
  const retrieval = await retrieveGroundedContext({
    userId: caller.userId,
    query: input.query,
    documentIds,
    abortSignal: signal,
  });
  return {
    passages: retrieval.citations.slice(0, input.limit).map(toPublicCitation),
    activeDocumentCount: retrieval.activeDocumentCount,
  };
}

/**
 * Answers a question from the caller's documents with the same engine as the
 * web chat. The turn is saved to the user's chat history like any other, and
 * paid for with the user's own model keys (or the shared allowance).
 */
export async function askAsCaller(
  caller: Caller,
  input: AskInput,
  sink: AnswerSink,
  signal: AbortSignal
): Promise<AnswerResult> {
  requireScope(caller, 'ask');
  const documentIds = resolveDocumentScope(caller, input.documentIds);
  if (documentIds && documentIds.length === 0) {
    throw new UserFacingError('This key has no documents it may use.', 403);
  }
  if (input.conversationId && caller.documentIds) {
    // Earlier turns may quote documents outside this key's list.
    throw new UserFacingError(
      'Keys limited to some documents cannot continue a conversation. Leave out conversationId.',
      400
    );
  }

  const turn = await startTurn({
    userId: caller.userId,
    conversationId: input.conversationId,
    userQuery: input.question,
    documentIds,
  });
  return answerQuestion(
    {
      userId: caller.userId,
      sessionKeys: undefined,
      modelId: input.modelId,
      reasoningEffort: input.reasoningEffort,
      documentIds,
      userQuery: input.question,
      turn,
      assistantMessageId: crypto.randomUUID(),
      signal,
    },
    sink
  );
}
