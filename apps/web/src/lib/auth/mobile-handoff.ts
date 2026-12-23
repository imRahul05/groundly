import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { z } from 'zod';

/**
 * Hands the Android app the browser's Groundly session, so the app stays signed
 * in as long as the website does instead of for one 15-minute token.
 *
 * The flow follows OAuth's PKCE for native apps (RFC 7636 and RFC 8252):
 * 1. The app makes a random `verifier`, and opens
 *    /auth/mobile-callback?challenge=<base64url(sha256(verifier))> in a Custom Tab.
 * 2. Signed in, that page asks POST /auth/mobile-handoff for a pass. The pass
 *    seals the session cookie, the challenge, the user and a 2-minute expiry with
 *    AES-256-GCM under a key derived from NEON_AUTH_COOKIE_SECRET.
 * 3. The page opens groundly://auth/callback?handoff=<pass>. Another app that
 *    claims the groundly:// scheme gets only the pass, which it can't read, change
 *    or use without the verifier, which never leaves the Groundly app.
 * 4. The app posts the pass and the verifier to /auth/mobile-handoff/exchange and
 *    gets the session cookie back, which it sets in its WebView.
 */

export const MOBILE_HANDOFF_TTL_MS = 2 * 60 * 1000;
/** Neon Auth's HTTPS session cookie name, as `@neondatabase/auth` names it. */
export const MOBILE_SESSION_COOKIE = '__Secure-neon-auth.session_token';
/** Non-HTTPS local dev fallback cookie name used by Better Auth on localhost. */
const DEV_SESSION_COOKIE = 'neon-auth.session_token';

const VERSION = 1;
const AAD = Buffer.from('groundly-mobile-handoff-v1');
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER_RE = /^[A-Za-z0-9_-]{43,128}$/;

export interface HandoffUser {
  id: string;
  email: string;
  name: string;
}

export interface HandoffPayload {
  /** Session cookie value, exactly as the browser sent it. */
  st: string;
  /** Session cookie name (defaults to MOBILE_SESSION_COOKIE when omitted). */
  cn?: string;
  /** base64url(sha256(verifier)) from the app. */
  ch: string;
  /** Pass expiry, ms since epoch. */
  exp: number;
  /** When the session itself ends, ms since epoch (0 if unknown). */
  se: number;
  u: HandoffUser;
}

const handoffPayloadSchema = z.object({
  st: z.string().min(1),
  cn: z.string().min(1).optional(),
  ch: z.string().regex(CHALLENGE_RE),
  exp: z.number().finite(),
  se: z.number().finite(),
  u: z.object({
    id: z.string().min(1),
    email: z.string().min(1),
    name: z.string().min(1),
  }),
});

export function isValidChallenge(value: string): boolean {
  return CHALLENGE_RE.test(value);
}

export function challengeFor(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

function deriveKey(secret: string): Buffer {
  return Buffer.from(
    hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.alloc(0), AAD, 32)
  );
}

export function sealHandoff(payload: HandoffPayload, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(secret), iv);
  cipher.setAAD(AAD);
  const body = Buffer.concat([
    cipher.update(JSON.stringify(payload), 'utf8'),
    cipher.final(),
  ]);
  return Buffer.concat([
    Buffer.from([VERSION]),
    iv,
    cipher.getAuthTag(),
    body,
  ]).toString('base64url');
}

export type OpenResult =
  | { ok: true; payload: HandoffPayload }
  | { ok: false; reason: 'malformed' | 'expired' | 'verifier' };

/** Opens a pass, checking its seal, its expiry and that the verifier matches. */
export function openHandoff(
  pass: string,
  verifier: string,
  secret: string,
  now: number = Date.now()
): OpenResult {
  if (pass.length === 0 || pass.length > 8192) {
    return { ok: false, reason: 'malformed' };
  }
  if (!VERIFIER_RE.test(verifier)) {
    return { ok: false, reason: 'verifier' };
  }

  let decryptedJson: string;
  try {
    const raw = Buffer.from(pass, 'base64url');
    if (raw.length < 1 + 12 + 16 + 2 || raw[0] !== VERSION) {
      return { ok: false, reason: 'malformed' };
    }
    const decipher = createDecipheriv(
      'aes-256-gcm',
      deriveKey(secret),
      raw.subarray(1, 13)
    );
    decipher.setAAD(AAD);
    decipher.setAuthTag(raw.subarray(13, 29));
    decryptedJson = Buffer.concat([
      decipher.update(raw.subarray(29)),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return { ok: false, reason: 'malformed' };
  }

  let parsedPayload: HandoffPayload;
  try {
    const validated = handoffPayloadSchema.safeParse(JSON.parse(decryptedJson));
    if (!validated.success) {
      return { ok: false, reason: 'malformed' };
    }
    parsedPayload = validated.data;
  } catch {
    return { ok: false, reason: 'malformed' };
  }

  if (parsedPayload.exp < now) {
    return { ok: false, reason: 'expired' };
  }

  const expected = Buffer.from(parsedPayload.ch, 'utf8');
  const actual = Buffer.from(challengeFor(verifier), 'utf8');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { ok: false, reason: 'verifier' };
  }

  return { ok: true, payload: parsedPayload };
}

/** Reads one cookie's value from a raw Cookie header without decoding it. */
export function readRawCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) {
      const value = part.slice(eq + 1).trim();
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

/**
 * Reads Neon Auth's session cookie from the raw Cookie header, checking the
 * production `__Secure-` cookie first and falling back to the plain local dev
 * cookie on non-HTTPS localhost.
 */
export function readSessionCookie(
  header: string | null
): { name: string; value: string } | null {
  const secureValue = readRawCookie(header, MOBILE_SESSION_COOKIE);
  if (secureValue) {
    return { name: MOBILE_SESSION_COOKIE, value: secureValue };
  }
  const devValue = readRawCookie(header, DEV_SESSION_COOKIE);
  if (devValue) {
    return { name: DEV_SESSION_COOKIE, value: devValue };
  }
  return null;
}
