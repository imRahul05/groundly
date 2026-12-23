import {
  getCircuitReason,
  isCircuitOpen,
  resetCircuit,
  tripCircuit,
} from './circuit-breaker.js';
import type {
  AdapterAttempt,
  ExternalAdapter,
  FallbackChainResult,
} from './types.js';

export interface FallbackChainOptions {
  perAdapterTimeoutMs?: number;
  totalTimeoutMs?: number;
  /** Optional predicate to treat an empty result as a fallback trigger. */
  isEmpty?: <T>(value: T) => boolean;
}

const DEFAULT_PER_ADAPTER_TIMEOUT_MS = 5_000;
const DEFAULT_TOTAL_TIMEOUT_MS = 12_000;

function shouldTripCircuit(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const msg = error.message.toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('402') ||
    msg.includes('rate limit') ||
    msg.includes('quota') ||
    msg.includes('credit') ||
    msg.includes('503')
  );
}

/**
 * Runs an ordered list of adapters until one succeeds with a non-empty result.
 * Enforces per-adapter and total timeouts plus automatic circuit breaking so
 * rate-limited or unconfigured providers cost 0ms on subsequent turns.
 */
export async function runFallbackChain<TInput, TResult>(
  adapters: readonly ExternalAdapter<TInput, TResult>[],
  input: TInput,
  signal: AbortSignal,
  options: FallbackChainOptions = {}
): Promise<FallbackChainResult<TResult>> {
  const perAdapterTimeoutMs =
    options.perAdapterTimeoutMs ?? DEFAULT_PER_ADAPTER_TIMEOUT_MS;
  const totalTimeoutMs = options.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS;
  const chainSignal = AbortSignal.any([
    signal,
    AbortSignal.timeout(totalTimeoutMs),
  ]);

  const attempts: AdapterAttempt[] = [];

  for (const adapter of adapters) {
    if (chainSignal.aborted) {
      break;
    }

    if (!adapter.isAvailable()) {
      attempts.push({
        adapterId: adapter.id,
        label: adapter.label,
        outcome: 'skipped',
        reason: 'not configured',
      });
      continue;
    }

    if (isCircuitOpen(adapter.id)) {
      attempts.push({
        adapterId: adapter.id,
        label: adapter.label,
        outcome: 'skipped',
        reason: getCircuitReason(adapter.id) ?? 'cooldown active',
      });
      continue;
    }

    try {
      const adapterSignal = AbortSignal.any([
        chainSignal,
        AbortSignal.timeout(perAdapterTimeoutMs),
      ]);
      const value = await adapter.execute(input, adapterSignal);
      if (options.isEmpty?.(value)) {
        attempts.push({
          adapterId: adapter.id,
          label: adapter.label,
          outcome: 'failed',
          reason: 'empty result',
        });
        continue;
      }
      resetCircuit(adapter.id);
      attempts.push({
        adapterId: adapter.id,
        label: adapter.label,
        outcome: 'ok',
      });
      return {
        value,
        providerId: adapter.id,
        providerLabel: adapter.label,
        attempts,
      };
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      const reason =
        error instanceof Error ? error.message.slice(0, 140) : 'request failed';
      if (shouldTripCircuit(error)) {
        tripCircuit(adapter.id, reason);
      }
      attempts.push({
        adapterId: adapter.id,
        label: adapter.label,
        outcome: 'failed',
        reason,
      });
    }
  }

  return {
    value: null,
    providerId: null,
    providerLabel: null,
    attempts,
  };
}
