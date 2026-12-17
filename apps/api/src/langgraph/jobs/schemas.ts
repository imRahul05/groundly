import { z } from 'zod';
import { REASONING_EFFORTS, reasoningEffortSchema } from '@groundly/shared';
import { fieldSpecSchema } from '../schemas.js';
import { MAX_FIELDS } from '../config.js';

// Users may leave out the other names; the planner's output must not.
const fieldsSchema = z
  .array(fieldSpecSchema.extend({ alsoCalled: z.array(z.string()).default([]) })).min(1).max(MAX_FIELDS);

export const createJobSchema = z.object({
  question: z.string().trim().min(1).max(2_000),
  modelId: z.string().min(1),
  reasoningEffort: reasoningEffortSchema.default(REASONING_EFFORTS.LOW),
  documentIds: z.array(z.string().uuid()).max(500).optional(),
  /** Leave out to let the planner choose the fields. */
  fields: fieldsSchema.optional(),
});
export type CreateJobRequest = z.infer<typeof createJobSchema>;

export const resumeJobSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve'), fields: fieldsSchema.optional() }),
  z.object({ action: z.literal('continue') }),
  z.object({ action: z.literal('cancel') }),
]);
export type ResumeJobRequest = z.infer<typeof resumeJobSchema>;

/** What an interrupt asks the user; also stored in the job row. */
export const interruptSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('approval') }),
  z.object({ kind: z.literal('review'), items: z.array(z.string()) }),
]);

/** The value a resume passes back into the graph. */
export const decisionSchema = z.object({
  action: z.enum(['approve', 'continue', 'cancel']),
  fields: fieldsSchema.optional(),
});
export type Decision = z.infer<typeof decisionSchema>;
