import { UserFacingError } from '../lib/errors.js';

/** What an access key or MCP sign-in may do. */
export const ACCESS_SCOPES = ['read', 'ask'] as const;
export type AccessScope = (typeof ACCESS_SCOPES)[number];

/**
 * Who is calling Groundly from outside the web app, and what they may touch.
 * Built from a Groundly access key or an MCP sign-in; every /v1 route and MCP
 * tool works from this instead of a browser session.
 */
export interface Caller {
  userId: string;
  via: 'api' | 'mcp';
  /** The access key used, when there was one. */
  keyId: string | null;
  /** The OAuth client, for an MCP sign-in. */
  clientId: string | null;
  scopes: ReadonlySet<AccessScope>;
  /** Documents this caller may use; null means every document. */
  documentIds: readonly string[] | null;
}

export class CallerScopeError extends UserFacingError {
  constructor(message: string) {
    super(message, 403);
    this.name = 'CallerScopeError';
  }
}

export function requireScope(caller: Caller, scope: AccessScope): void {
  if (!caller.scopes.has(scope)) {
    throw new CallerScopeError(
      scope === 'ask'
        ? 'This key can only search and list documents. Create a key with the "ask" permission to get answers.'
        : 'This key is not allowed to read documents.'
    );
  }
}

/**
 * The documents one request may use: the ones it asked for, which must all be
 * allowed for this caller, or else everything the caller is allowed.
 * Undefined means no limit.
 */
export function resolveDocumentScope(
  caller: Caller,
  requested: readonly string[] | undefined
): string[] | undefined {
  const allowed = caller.documentIds;
  if (requested && requested.length > 0) {
    if (allowed) {
      const allowedSet = new Set(allowed);
      const outside = requested.filter((id) => !allowedSet.has(id));
      if (outside.length > 0) {
        throw new CallerScopeError(
          `This key is not allowed to use ${outside.length === 1 ? 'that document' : 'some of those documents'}.`
        );
      }
    }
    return [...new Set(requested)];
  }
  return allowed ? [...allowed] : undefined;
}

export function normalizeScopes(values: readonly string[]): Set<AccessScope> {
  const scopes = new Set<AccessScope>();
  for (const value of values) {
    if ((ACCESS_SCOPES as readonly string[]).includes(value)) {
      scopes.add(value as AccessScope);
    }
  }
  return scopes;
}
