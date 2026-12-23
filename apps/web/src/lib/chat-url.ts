/** Signed-in home: a new chat. */
export const NEW_CHAT_PATH = '/home';
export const LIBRARY_PATH = '/library';
/** Sign-in and sign-up page. */
export const LOGIN_PATH = '/login';
/** Mobile OAuth handoff back to the native Android app. */
export const MOBILE_AUTH_CALLBACK_PATH = '/auth/mobile-callback';
/** The same page carrying the Android app's PKCE challenge (base64url SHA-256). */
const MOBILE_CALLBACK_WITH_CHALLENGE_RE =
  /^\/auth\/mobile-callback\?challenge=[A-Za-z0-9_-]{43}$/;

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

/**
 * A workspace path that is safe to return to after signing in, or null.
 * Only the home, the library and chat links qualify, so a crafted `?next=`
 * can never send someone to another site.
 */
export function safeReturnPath(value: string | null | undefined): string | null {
  if (!value) return null;
  if (
    value === NEW_CHAT_PATH ||
    value === LIBRARY_PATH ||
    value === MOBILE_AUTH_CALLBACK_PATH ||
    MOBILE_CALLBACK_WITH_CHALLENGE_RE.test(value)
  ) {
    return value;
  }
  const chatId = parseChatPath(value);
  return chatId ? buildChatPath(chatId) : null;
}

/** The sign-in page, remembering a workspace page to come back to. */
export function buildLoginPath(returnPath: string | null): string {
  const next = safeReturnPath(returnPath);
  return next && next !== NEW_CHAT_PATH
    ? `${LOGIN_PATH}?next=${encodeURIComponent(next)}`
    : LOGIN_PATH;
}
