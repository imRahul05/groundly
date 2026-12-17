export const NEW_CHAT_PATH = '/';
export const LIBRARY_PATH = '/library';

const CHAT_PATH_RE =
  /^\/chat\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/i;

export function buildChatPath(conversationId: string | null): string {
  return conversationId ? `/chat/${conversationId}` : NEW_CHAT_PATH;
}

/** Conversation id in a `/chat/<id>` path, or null for any other path. */
export function parseChatPath(pathname: string): string | null {
  return CHAT_PATH_RE.exec(pathname)?.[1]?.toLowerCase() ?? null;
}

export function readChatIdFromUrl(): string | null {
  return typeof window === 'undefined'
    ? null
    : parseChatPath(window.location.pathname);
}

/**
 * Points the address bar at a chat without a page navigation. Next.js keeps
 * its router in sync with these native history calls.
 *
 * `push` adds a Back step and suits a user's click; `replace` is for changes
 * the app makes by itself, such as a new chat receiving its id.
 */
export function setChatUrl(
  conversationId: string | null,
  mode: 'push' | 'replace'
): void {
  const path = buildChatPath(conversationId);
  if (window.location.pathname === path) {
    return;
  }
  if (mode === 'push') {
    window.history.pushState(null, '', path);
  } else {
    window.history.replaceState(null, '', path);
  }
}
