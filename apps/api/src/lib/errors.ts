import { APICallError } from 'ai';

/**
 * An error whose message is written for the end user and is safe to show
 * as-is (quota reached, missing API key, and so on).
 */
export class UserFacingError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'UserFacingError';
    this.status = status;
  }
}

const GENERIC_GENERATION_ERROR =
  'Something went wrong while generating the answer. Please try again.';

/**
 * Turns any error into a message that is safe to stream back to the browser.
 * Messages we wrote for users pass through; provider failures are mapped to
 * a short explanation; anything else is replaced with a generic message so
 * internal details never reach the client. Callers log the original error.
 */
export function toClientErrorMessage(error: unknown): string {
  if (error instanceof UserFacingError) {
    return error.message;
  }

  if (APICallError.isInstance(error)) {
    const status = error.statusCode;
    if (status === 401 || status === 403) {
      return 'The model provider rejected the API key. Check it in API Keys and try again.';
    }
    if (status === 429) {
      return 'The model provider is rate limiting requests right now. Please try again in a moment.';
    }
    if (status !== undefined && status >= 500) {
      return 'The model provider is having trouble right now. Please try again in a moment.';
    }
  }

  return GENERIC_GENERATION_ERROR;
}
