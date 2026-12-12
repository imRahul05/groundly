import type { KeyProvider } from '@groundly/shared';

type SessionKeyMap = Partial<Record<KeyProvider, string>>;
export type SessionKeyFlags = Partial<Record<KeyProvider, boolean>>;

// Module-private in-memory store: raw keys are never exposed to React state,
// props, DevTools, localStorage, or sessionStorage.
const sessionKeys: SessionKeyMap = {};
const listeners = new Set<() => void>();

function notifyListeners(): void {
  listeners.forEach((listener) => listener());
}

export function hasSessionKey(provider: KeyProvider): boolean {
  return Boolean(sessionKeys[provider]);
}

export function getSessionKeyFlags(): SessionKeyFlags {
  const flags: SessionKeyFlags = {};
  (Object.keys(sessionKeys) as KeyProvider[]).forEach((provider) => {
    if (sessionKeys[provider]) {
      flags[provider] = true;
    }
  });
  return flags;
}

export function setSessionKey(provider: KeyProvider, rawKey: string): void {
  const trimmed = rawKey.trim();
  if (trimmed.length === 0) {
    delete sessionKeys[provider];
  } else {
    sessionKeys[provider] = trimmed;
  }
  notifyListeners();
}

export function deleteSessionKey(provider: KeyProvider): void {
  delete sessionKeys[provider];
  notifyListeners();
}

export function clearAllSessionKeys(): void {
  (Object.keys(sessionKeys) as KeyProvider[]).forEach((k) => {
    delete sessionKeys[k];
  });
  notifyListeners();
}

export function buildSessionKeyHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  if (sessionKeys.google) headers['x-byok-google'] = sessionKeys.google;
  if (sessionKeys.openai) headers['x-byok-openai'] = sessionKeys.openai;
  if (sessionKeys.anthropic) headers['x-byok-anthropic'] = sessionKeys.anthropic;
  if (sessionKeys.llamaparse) headers['x-byok-llamaparse'] = sessionKeys.llamaparse;
  if (sessionKeys.deepgram) headers['x-byok-deepgram'] = sessionKeys.deepgram;
  return headers;
}

export function subscribeSessionKeys(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
