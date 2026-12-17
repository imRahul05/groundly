/** Said when the provider's own safety filter blocks the planning call. */
export const SAFETY_REFUSAL_REPLY =
  "Let's keep it professional — I'm here to analyze your uploaded documents, not that. Ask me a real question about your files!";

/**
 * Detects when the model provider's own safety classifier blocked the prompt,
 * so the turn is refused cleanly instead of failing open into a search.
 */
export function isSafetyBlockError(error: Error | string | null | undefined): boolean {
  const message =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === 'string'
        ? error
        : '';
  return /content[-_\s]?filter|prohibited[-_\s]?content|safety[-_\s]?(?:block|filter|rating|policy)|blocked\s+(?:by|due\s+to)\s+safety|sexually[-_\s]?explicit/i.test(
    message
  );
}
