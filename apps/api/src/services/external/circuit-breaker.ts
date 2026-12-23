const DEFAULT_COOLDOWN_MS = 5 * 60 * 1000;

interface CircuitEntry {
  openUntil: number;
  reason: string;
}

const circuits = new Map<string, CircuitEntry>();

/** True when a provider recently hit 429/402/5xx and should be skipped temporarily. */
export function isCircuitOpen(providerId: string, now = Date.now()): boolean {
  const entry = circuits.get(providerId);
  if (!entry) return false;
  if (now >= entry.openUntil) {
    circuits.delete(providerId);
    return false;
  }
  return true;
}

export function getCircuitReason(providerId: string): string | undefined {
  return circuits.get(providerId)?.reason;
}

export function tripCircuit(
  providerId: string,
  reason: string,
  cooldownMs: number = DEFAULT_COOLDOWN_MS,
  now = Date.now()
): void {
  circuits.set(providerId, {
    openUntil: now + cooldownMs,
    reason,
  });
}

export function resetCircuit(providerId: string): void {
  circuits.delete(providerId);
}

export function clearAllCircuits(): void {
  circuits.clear();
}
