import { z } from 'zod';

// Gemini's response schema supports neither .max() nor nullable unions well,
// so list lengths are enforced in code and every field is required.

export const planSchema = z.object({
  question: z
    .string()
    .describe('The latest message rewritten to stand alone.'),
  searches: z
    .array(z.string())
    .describe('One to six short document searches.'),
});
export type Plan = z.infer<typeof planSchema>;

export const gradeSchema = z.object({
  relevantIds: z
    .array(z.number().int())
    .describe('Ids of passages that help answer the question.'),
  missingParts: z
    .array(z.string())
    .describe('Parts of the question that no passage has evidence for.'),
});
export type Grade = z.infer<typeof gradeSchema>;

export const rewriteSchema = z.object({
  searches: z
    .array(z.string())
    .describe('New searches, only for the missing parts.'),
});
export type Rewrite = z.infer<typeof rewriteSchema>;

export const checkSchema = z.object({
  unsupportedClaims: z
    .array(z.string())
    .describe('Statements in the answer that the passages do not support.'),
  unansweredParts: z
    .array(z.string())
    .describe('Parts of the question the answer does not address.'),
});
export type Check = z.infer<typeof checkSchema>;
