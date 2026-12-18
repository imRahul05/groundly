# Groundly API and MCP server

Other apps and AI assistants can use a Groundly account's documents in two ways:

- **The `/v1` API:** plain HTTPS calls, for scripts, back ends and automation tools.
- **The `/mcp` server:** for MCP clients such as Claude, Cursor or ChatGPT connectors.

Both use the same answer engine as the web chat, so an answer from either one has the same steps, citations, confidence level and citation check. Both are served by the Express API (`apps/api`) at the root, beside `/api`.

## Access keys

A user makes a key in **Settings > Access keys**. A key:

- looks like `gly_` followed by 43 characters, and is shown once. Groundly stores only its SHA-256 hash.
- has one or both scopes: `read` (list documents and search passages) and `ask` (written answers).
- can be limited to some documents. A limited key can't continue an earlier conversation, because earlier turns may quote other documents.
- works until it is revoked. Each user can have 20 live keys.

Send it as a bearer token:

```
Authorization: Bearer gly_...
```

Answers asked with a key are paid for like the user's own chats: with their saved model keys, or with the shared free allowance when they have none. They are saved to the user's chat history. `usage.freeTokens` says how much an answer took from the free allowance (null when the user's own key paid). Keys from the browser-only "this session" option can't be used, since the API never sees them.

Each key may make `ACCESS_MAX_REQUESTS_PER_MINUTE` requests a minute (60 by default). The usual per-user chat and free-allowance limits still apply to answers.

## The /v1 API

### GET /v1/documents

Lists the documents the key can use.

```bash
curl https://api.example.com/v1/documents -H "Authorization: Bearer $GROUNDLY_KEY"
```

```json
{ "documents": [{ "id": "…", "title": "Lease", "filename": "lease.pdf", "mimeType": "application/pdf",
  "status": "ready", "pageCount": 12, "versionNumber": 2, "updatedAt": "2026-12-18T10:00:00.000Z" }] }
```

### POST /v1/search

Returns the best matching passages without writing an answer. Needs `read`.

| Field | Type | |
| --- | --- | --- |
| `query` | string, up to 2,000 characters | required |
| `documentIds` | uuid[] | optional, defaults to every document the key may use |
| `limit` | 1 to 20 | optional, default 8 |

### POST /v1/answers

Answers a question from the documents. Needs `ask`.

| Field | Type | |
| --- | --- | --- |
| `question` | string, up to 16,000 characters | required |
| `documentIds` | uuid[] | optional |
| `conversationId` | uuid from an earlier answer | optional, continues that chat |
| `modelId` | a Groundly model id | optional |
| `reasoningEffort` | as in the web app | optional |
| `stream` | boolean | optional, see below |

```bash
curl https://api.example.com/v1/answers \
  -H "Authorization: Bearer $GROUNDLY_KEY" \
  -H "Content-Type: application/json" \
  -d '{"question": "When can the lease be renewed?"}'
```

```json
{
  "id": "…",
  "conversationId": "…",
  "answer": "The lease can be renewed for two years with 90 days' notice [1].",
  "citations": [{ "index": 1, "documentId": "…", "documentTitle": "Lease", "versionNumber": 2,
    "pageNumber": 7, "sectionPath": "Renewal", "excerpt": "…", "text": "…" }],
  "confidence": "high",
  "verification": { "…": "…" },
  "usage": { "modelId": "…", "totalTokens": 5120, "costUsd": 0.0031, "freeTokens": null }
}
```

**Streaming.** Send `"stream": true` or `Accept: text/event-stream` to get server-sent events as the answer is written:

| Event | Data |
| --- | --- |
| `conversation` | `{ id, title }` |
| `step` | `{ id, label, detail, status }`, one per engine step |
| `citations` | `{ citations, confidence }`, sent again if the sources change |
| `delta` | `{ text }`, the next piece of the answer |
| `verification` | the citation check |
| `done` | the whole answer, as in the JSON reply |
| `error` | `{ status, error }` |

The model's private reasoning is never sent.

**Errors** are JSON `{ "error": "…" }` with status 400 (bad input), 401 (missing, invalid or revoked key), 403 (scope or document not allowed by the key), 429 (rate or allowance limit) or 500.

## The MCP server

The MCP endpoint is `POST /mcp` (Streamable HTTP, stateless). It speaks the 2026-07-28 protocol and serves older 2025 clients through the SDK's stateless fallback. Tools:

| Tool | Scope | What it does |
| --- | --- | --- |
| `list_documents` | read | Document ids, titles and status |
| `search_documents` | read | Matching passages with document, page and section |
| `ask_documents` | ask | A cited answer, confidence and citation check; reports engine steps as progress when the client asks for progress |

A key without a scope doesn't see that scope's tools.

Most clients take a URL and a header. For example:

```json
{
  "mcpServers": {
    "groundly": {
      "type": "http",
      "url": "https://api.example.com/mcp",
      "headers": { "Authorization": "Bearer gly_..." }
    }
  }
}
```

### Optional: sign in with OAuth instead of a key

Clients that support MCP authorization can connect with just the URL: the user signs in to Groundly and approves the app, and Neon Auth issues the client a token for `/mcp`. This is off by default. To turn it on:

1. Enable Neon Auth's OAuth provider for the project, with these settings (in the Neon Console or CLI):
   - login page: `https://YOUR-WEB-APP/oauth/login`
   - consent page: `https://YOUR-WEB-APP/oauth/consent`
   - MCP resource / audience: `https://YOUR-API/mcp`
   - dynamic client registration on, so MCP clients can register themselves.
2. Set on the API: `MCP_OAUTH=true`, `API_PUBLIC_URL` (or `MCP_RESOURCE_URL`), and `NEON_AUTH_OAUTH_ISSUER` if Neon's tokens use an issuer other than `NEON_AUTH_BASE_URL`.
3. Check `GET /.well-known/oauth-protected-resource/mcp` returns the resource and Neon Auth as its authorization server.

The API accepts a token only if Neon Auth signed it (EdDSA, from its JWKS), its issuer matches, and its audience is the MCP address, so a web session token is never accepted on `/mcp`. The user must have signed in to the Groundly web app at least once. An OAuth-connected app may search and ask across all the user's documents.

This path depends on Neon Auth's OAuth provider, which is in beta. Test it with a real client (for example the MCP Inspector) before telling users about it. Access keys don't depend on it.

## Deploying

1. Run `pnpm db:push` against the production database. It adds the `access_keys` table and its indexes. The table is outside row-level security on purpose: it is read before the user is known and holds no document data.
2. Set `API_PUBLIC_URL` on the API so the settings panel shows the right addresses.
3. On Vercel, the existing rewrite sends every path to Express, so `/v1` and `/mcp` work with no other change.

## Code map

| Path | |
| --- | --- |
| `apps/api/src/access/access-keys.ts` | Make, list, revoke and check keys |
| `apps/api/src/access/caller.ts` | Who is calling, and what their key allows |
| `apps/api/src/access/oauth.ts` | Checks Neon Auth tokens for `/mcp` |
| `apps/api/src/access/service.ts` | List, search and ask for a caller, shared by `/v1` and `/mcp` |
| `apps/api/src/answer/other-sinks.ts` | Quiet and server-sent-event outputs for the answer engine |
| `apps/api/src/routes/v1.ts`, `routes/mcp.ts`, `routes/access-keys.ts` | The HTTP routes |
| `apps/api/src/mcp/server.ts` | The MCP tools |
| `apps/web/src/components/workspace/access-keys-panel.tsx` | Settings > Access keys |
| `apps/web/src/app/oauth/` | Sign-in and consent pages for MCP OAuth |
