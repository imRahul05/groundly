import { z } from 'zod';

/** What nodes write with `config.writer`; the run loop reads them back. */
export const streamEventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), delta: z.string() }),
  z.object({ kind: z.literal('reasoning'), delta: z.string() }),
]);
export type StreamEvent = z.infer<typeof streamEventSchema>;
