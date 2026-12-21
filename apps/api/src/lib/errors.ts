import { APICallError, RetryError } from 'ai';
import type { Response } from 'express';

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

const CONTEXT_OVERFLOW_PATTERN =
  /context[_ -]?length|maximum context|too many tokens|token limit|prompt is too long|exceeds.*context/i;

const DEGRADED_ENDPOINT_PATTERN =
  /degraded function|cannot be invoked|model.*unavailable|endpoint.*degraded/i;

const SECRET_PATTERN =
  /\b(?:Bearer\s+[^\s"']+|nvapi-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{16,})\b/gi;

/** Scrubs Bearer tokens and known provider API key formats before logging. */
export function redactSecrets(input: string): string {
  return input.replace(SECRET_PATTERN, '[REDACTED]');
}

/**
 * Turns any error into a message that is safe to stream back to the browser.
 * Messages we wrote for users pass through; provider failures are mapped to
 * a short explanation; anything else is replaced with a generic message so
 * internal details never reach the client. Callers log the original error.
 */
export function toClientErrorMessage(
  error: unknown,
  fallback: string = GENERIC_GENERATION_ERROR
): string {
  if (RetryError.isInstance(error)) {
    return toClientErrorMessage(error.lastError, fallback);
  }

  if (error instanceof UserFacingError) {
    return error.message;
  }

  if (APICallError.isInstance(error)) {
    const status = error.statusCode;
    const rawDetail = `${error.message ?? ''} ${error.responseBody ?? ''}`;
    if (status === 401) {
      return 'The model provider rejected the API key. Check or update it in API Keys and try again.';
    }
    if (status === 403) {
      return 'Your account or API key does not have access to this model endpoint. Check your provider permissions or pick another model.';
    }
    if (status === 404) {
      return 'This model is currently unavailable or not found on the provider. Please select another model.';
    }
    if (status === 429) {
      return 'The model provider is rate limiting requests or its usage allowance was reached. Please wait a moment and try again.';
    }
    if (
      (status === 400 || status === 413 || status === 422) &&
      CONTEXT_OVERFLOW_PATTERN.test(rawDetail)
    ) {
      return 'This question and retrieved document context exceeded the model’s context window. Try scoping to fewer documents or starting a new chat.';
    }
    if (status === 400 && DEGRADED_ENDPOINT_PATTERN.test(rawDetail)) {
      return 'This model endpoint is currently degraded or unavailable on the provider. Please select another model.';
    }
    if (status === 400 || status === 422) {
      return 'The model provider rejected the request parameters for this model. Try another model or adjust your prompt.';
    }
    if (status !== undefined && status >= 500) {
      return 'The model provider is having trouble right now. Please try again in a moment.';
    }
  }

  if (
    error instanceof Error &&
    (error.name === 'TimeoutError' || error.name === 'AbortError')
  ) {
    return 'The model provider timed out before completing the response. Please try again.';
  }

  return fallback;
}

/**
 * Sends a failed request's response. Anything we did not write for users is
 * logged (with secrets redacted) and replaced with `fallback`.
 */
export function sendRouteError(
  res: Response,
  error: unknown,
  fallback: string
): void {
  const isExpected = error instanceof UserFacingError;
  if (!isExpected) {
    const summary =
      error instanceof Error
        ? `${error.name}: ${redactSecrets(error.message)}`
        : redactSecrets(String(error));
    console.error(`[api] ${fallback}: ${summary}`);
  }
  res
    .status(isExpected ? error.status : 500)
    .json({ error: toClientErrorMessage(error, fallback) });
}
