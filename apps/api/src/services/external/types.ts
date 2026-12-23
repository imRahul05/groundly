import type { ExternalSourceType } from '@groundly/shared';

export interface ExternalEvidenceItem {
  sourceType: ExternalSourceType;
  title: string;
  url: string;
  domain: string;
  content: string;
  snippet: string;
  provider: string;
}

export interface ExternalAdapter<TInput, TResult> {
  /** Stable provider id used for circuit breaking and trace logs. */
  id: string;
  /** Human-readable provider label shown in sub-agent trace & citations. */
  label: string;
  /** False when a provider requires a key that is not configured. */
  isAvailable: () => boolean;
  execute: (input: TInput, signal: AbortSignal) => Promise<TResult>;
}

export interface AdapterAttempt {
  adapterId: string;
  label: string;
  outcome: 'ok' | 'skipped' | 'failed';
  reason?: string;
}

export interface FallbackChainResult<TResult> {
  value: TResult | null;
  providerId: string | null;
  providerLabel: string | null;
  attempts: AdapterAttempt[];
}
