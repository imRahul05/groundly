/**
 * End-to-end answer eval. Talks to a running API over HTTP, so the same cases
 * can score any version of the server.
 *
 *   EVAL_BASE_URL=http://localhost:4000 EVAL_MODEL=gemini-4-hydrogen pnpm eval
 *
 * The API must run in LOCAL_DOCKER_SANDBOX mode against a throwaway database:
 * this script uploads and deletes documents.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { buildChartSpec, CHART_TYPES, parseChartHint } from '@groundly/shared';

const here = path.dirname(fileURLToPath(import.meta.url));
const baseUrl = process.env.EVAL_BASE_URL ?? 'http://localhost:4000';
const modelId = process.env.EVAL_MODEL ?? 'gemini-4-hydrogen';
const secondModelId = process.env.EVAL_SECOND_MODEL ?? 'gemini-3.5-flash-lite';
const label = process.env.EVAL_LABEL ?? 'run';
const suiteFile = process.env.EVAL_SUITE ?? 'cases.json';
const only = process.env.EVAL_ONLY?.split(',');
const retrievalOnly = process.env.EVAL_RETRIEVAL_ONLY === '1';
const delayMs = Number(process.env.EVAL_DELAY_MS ?? 0);
const minPassRate = Number(process.env.EVAL_MIN_PASS_RATE ?? 0);

const suiteSchema = z.object({
  documents: z.array(z.object({ key: z.string(), path: z.string() })),
  cases: z.array(
    z.object({
      id: z.string(),
      tags: z.array(z.string()),
      scope: z.array(z.string()).optional(),
      turns: z.array(z.string()).min(1),
      include: z.array(z.string()).default([]),
      exclude: z.array(z.string()).default([]),
      evidence: z.array(z.string()).default([]),
      /** The right answer in words, for a person judging the results. */
      expected: z.string().optional(),
      noCitations: z.boolean().optional(),
      switchModel: z.boolean().optional(),
      /** Chart types that fit; an empty list means a chart would be wrong. */
      chart: z.array(z.enum(CHART_TYPES)).optional(),
    })
  ),
});

const eventSchema = z.looseObject({
  type: z.string(),
  delta: z.string().optional(),
  errorText: z.string().optional(),
  data: z.looseObject({}).optional(),
});

const citationsSchema = z.object({
  items: z.array(z.object({ content: z.string(), documentTitle: z.string() })),
});
const usageSchema = z.looseObject({
  inputTokens: z.number(),
  outputTokens: z.number(),
  totalTokens: z.number(),
  cachedInputTokens: z.number().optional(),
  overheadTokens: z.number().optional(),
});

interface Turn {
  text: string;
  error: string | null;
  conversationId: string | null;
  passages: string[];
  usage: z.infer<typeof usageSchema> | null;
  ms: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function listDocuments() {
  const res = await fetch(`${baseUrl}/api/documents`);
  return z
    .object({
      documents: z.array(
        z.looseObject({
          id: z.string(),
          latestVersion: z
            .looseObject({ status: z.string(), errorMessage: z.string().nullable() })
            .nullable(),
        })
      ),
    })
    .parse(await res.json()).documents;
}

async function upload(file: string): Promise<string> {
  const form = new FormData();
  form.append('file', new Blob([await fs.readFile(file)]), path.basename(file));
  const res = await fetch(`${baseUrl}/api/documents/upload`, { method: 'POST', body: form });
  const body = await res.text();
  if (!res.ok) throw new Error(`upload ${path.basename(file)}: ${res.status} ${body}`);
  const { documentId } = z.object({ documentId: z.string() }).parse(JSON.parse(body));
  for (let i = 0; i < 120; i++) {
    const doc = (await listDocuments()).find((d) => d.id === documentId);
    if (doc?.latestVersion?.status === 'ready') return documentId;
    if (doc?.latestVersion?.status === 'failed') {
      throw new Error(`ingest ${path.basename(file)}: ${doc.latestVersion.errorMessage}`);
    }
    await sleep(1000);
  }
  throw new Error(`ingest ${path.basename(file)} timed out`);
}

async function ask(
  question: string,
  model: string,
  conversationId: string | null,
  documentIds?: string[]
): Promise<Turn> {
  const started = Date.now();
  const res = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...(conversationId ? { conversationId } : {}),
      ...(documentIds ? { documentIds } : {}),
      modelId: model,
      reasoningEffort: 'low',
      messages: [{ role: 'user', parts: [{ type: 'text', text: question }] }],
    }),
  });
  const turn: Turn = { text: '', error: null, conversationId, passages: [], usage: null, ms: 0 };
  const raw = await res.text();
  if (!res.ok) turn.error = `${res.status} ${raw.slice(0, 200)}`;
  for (const line of raw.split('\n')) {
    if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
    const event = eventSchema.parse(JSON.parse(line.slice(6)));
    if (event.type === 'text-delta') turn.text += event.delta ?? '';
    if (event.type === 'error') turn.error = event.errorText ?? 'stream error';
    if (event.type === 'data-conversation') turn.conversationId = z.object({ id: z.string() }).parse(event.data).id;
    if (event.type === 'data-citations') turn.passages = citationsSchema.parse(event.data).items.map((i) => i.content);
    if (event.type === 'data-usage') turn.usage = usageSchema.parse(event.data);
  }
  turn.ms = Date.now() - started;
  return turn;
}

/** Type of the chart a reader would see first, or null for none. */
function readSuggestedChart(text: string): string | null {
  const [before = '', hint] = text.split('```chart\n');
  if (hint === undefined) return null;
  // Like the app, use the nearest table above the hint.
  const table = before.match(/(?:^\|.*\|[ \t]*(?:\n|$))+/gm)?.at(-1);
  if (!table) return 'misplaced';
  const [headers = [], , ...rows] = table
    .trim()
    .split('\n')
    .map((line) => line.trim().slice(1, -1).split('|').map((cell) => cell.trim()));
  const spec = buildChartSpec(headers, rows, parseChartHint(hint.split('```')[0] ?? ''));
  return spec?.type ?? 'unusable';
}

const suite = suiteSchema.parse(
  JSON.parse(await fs.readFile(path.join(here, suiteFile), 'utf8'))
);

const health = await fetch(`${baseUrl}/api/account/me`);
if (!(await health.text()).includes('evaluator@groundly.local')) {
  throw new Error('Refusing to run: the API is not in LOCAL_DOCKER_SANDBOX mode.');
}

for (const doc of await listDocuments()) {
  await fetch(`${baseUrl}/api/documents/${doc.id}`, { method: 'DELETE' });
}
const docIds = new Map<string, string>();
for (const doc of suite.documents) docIds.set(doc.key, await upload(path.join(here, doc.path)));

const results = [];
for (const testCase of suite.cases) {
  if (only && !only.includes(testCase.id)) continue;
  const scope = testCase.scope?.map((key) => docIds.get(key) ?? '');
  let last: Turn | null = null;
  let tokens = 0;
  let cached = 0;

  for (const [i, question] of testCase.turns.entries()) {
    const model = testCase.switchModel && i % 2 === 1 ? secondModelId : modelId;
    last = await ask(question, model, last?.conversationId ?? null, scope);
    tokens += last.usage?.totalTokens ?? 0;
    cached += last.usage?.cachedInputTokens ?? 0;
    if (delayMs) await sleep(delayMs);
  }
  if (!last) continue;
  const { text, passages, error } = last;
  const uncited = testCase.evidence.length > 0 && !/\[\d+/.test(text);
  const failures: string[] = [];
  if (error) failures.push(`error: ${error}`);
  // PDF text wraps mid-phrase, so compare with whitespace collapsed.
  const missed = testCase.evidence.filter((e) => !passages.some((p) => p.replace(/\s+/g, ' ').includes(e)));
  if (missed.length > 0) failures.push(`not retrieved: ${missed.join(', ')}`);
  if (!retrievalOnly) {
    for (const re of testCase.include) if (!new RegExp(re, 'i').test(text)) failures.push(`missing /${re}/`);
    for (const re of testCase.exclude) if (new RegExp(re, 'i').test(text)) failures.push(`forbidden /${re}/`);
  }
  const chart = readSuggestedChart(text);
  if (testCase.chart && !retrievalOnly) {
    const isExpected = testCase.chart.some((type) => type === chart);
    if (testCase.chart.length === 0 ? chart !== null : !isExpected) failures.push(`chart: ${chart ?? 'none'}`);
  }
  if (testCase.noCitations && passages.length > 0) failures.push('searched for small talk');
  results.push({ id: testCase.id, tags: testCase.tags, pass: failures.length === 0, failures, tokens, cached, uncited, chart, ms: last.ms, retrieved: missed.length === 0, hasEvidence: testCase.evidence.length > 0, question: testCase.turns.at(-1), expected: testCase.expected, text });
  console.log(`${failures.length === 0 ? 'PASS' : 'FAIL'} ${testCase.id} ${tokens}tok ${last.ms}ms ${failures.join('; ')}`);
}

const passed = results.filter((r) => r.pass).length;
const withEvidence = results.filter((r) => r.hasEvidence);
const sortedMs = results.map((r) => r.ms).sort((a, b) => a - b);
const summary = {
  label,
  modelId,
  passed,
  total: results.length,
  retrievalHits: `${withEvidence.filter((r) => r.retrieved).length}/${withEvidence.length}`,
  uncitedAnswers: results.filter((r) => r.uncited).map((r) => r.id),
  charts: results.filter((r) => r.chart).map((r) => `${r.id}: ${r.chart}`),
  totalTokens: results.reduce((sum, r) => sum + r.tokens, 0),
  cachedTokens: results.reduce((sum, r) => sum + r.cached, 0),
  medianMs: sortedMs[Math.floor(sortedMs.length / 2)],
};
console.log(JSON.stringify(summary, null, 2));
await fs.mkdir(path.join(here, 'results'), { recursive: true });
await fs.writeFile(
  path.join(here, 'results', `${new Date().toISOString().replace(/[:.]/g, '-')}-${label}.json`),
  JSON.stringify({ summary, results }, null, 2)
);

const criticalFailed = results.some((r) => !r.pass && r.tags.includes('critical'));
if (passed / Math.max(results.length, 1) < minPassRate || (minPassRate > 0 && criticalFailed)) {
  process.exit(1);
}
