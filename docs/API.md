# Concord HTTP API Reference

Complete route reference for the Concord HTTP API (`services/api/src/api.ts`, `services/api/src/auth-api.ts`), plus error shapes and `curl` usage.

All JSON endpoints expect `Content-Type: application/json` for request bodies and return `Cache-Control: no-store`. Request body sizes are capped at **16 KiB** on `/api/auth/*`, **10 MiB** on CSV upload endpoints (`/registers`, `/journal`, `/instructions`), and **128 KiB** on all other routes (oversized payloads return `413` with `{"error":"That upload is too large."}`).

## Authentication, CSRF and Same-Origin Rules

Concord authenticates browser and HTTP clients with an `HttpOnly`, `SameSite=Strict` session cookie (`__Host-concord_session` on HTTPS, `concord_session` on local HTTP).

- **Same-origin check on mutations:** Every state-changing request (`POST`, `PUT`, `PATCH`, `DELETE`) under `/api/*` must present either `Sec-Fetch-Site: same-origin` (sent automatically by browsers) or an `Origin` header matching `CONCORD_PUBLIC_URL` (default `http://127.0.0.1:4400`). Requests missing both or naming another origin fail with `403 {"error":"This request did not come from the Concord dashboard."}`.
- **Why plain `curl` needs `-H "Origin: ..."`:** `curl` does not send `Sec-Fetch-Site` or `Origin` by default. Every `POST`/`PUT`/`PATCH`/`DELETE` call from `curl` or a script must pass `-H "Origin: <CONCORD_PUBLIC_URL>"` and `-H "Content-Type: application/json"`, alongside a cookie jar (`-c cookies.txt` / `-b cookies.txt`).
- **Workspace context header (`x-concord-org`):** Browser mutations (`Sec-Fetch-Site` present) must include `x-concord-org: <orgId>`. Any request supplying an `x-concord-org` that does not match the active session workspace fails with `409`.
- **Roles:** Routes marked **public** require no session; **member** requires any signed-in workspace member (member or owner); **owner** requires the workspace `owner` role (otherwise `403`).

### `curl` Examples

```bash
BASE="http://127.0.0.1:4400"

# 1. Sign in (saves the session cookie to cookies.txt; Origin is required for POST)
curl -fsS -c cookies.txt \
  -X POST "$BASE/api/auth/signin" \
  -H "Origin: $BASE" \
  -H "Content-Type: application/json" \
  -d '{"email":"ops@example.com","password":"correct horse battery"}'

# 2. Read workspace overview (GET does not require Origin)
curl -fsS -b cookies.txt "$BASE/api/overview"

# 3. Watch a Stellar asset (mutation requires Origin + Content-Type: application/json)
curl -fsS -b cookies.txt \
  -X POST "$BASE/api/assets" \
  -H "Origin: $BASE" \
  -H "Content-Type: application/json" \
  -d '{"network":"testnet","asset":"FUND:G..."}'
```

---

## Health

| Route | Role | Request | Response & Status | Throttle |
|---|---|---|---|---|
| `GET /api/health` | public | — | `200` `{ ok: true }` (pings `control.db`) | none |
| `POST /api/client-errors` | public | `{ message, componentStack?, route?, appVersion? }` (up to 16 KiB) | `204` (logs the crash); `400`/`413`/`429` | 20 / 10 min per IP |
| `GET /api/proofs/:asset/:pack` | public | — | `200` the proof recorded on testnet for an audit pack digest; `400`/`404`/`429`/`502` | 60 / 10 min per IP |

---

## Authentication & Sessions

| Route | Role | Request Body / Query | Response & Status | Throttle |
|---|---|---|---|---|
| `GET /api/auth/config` | public | — | `200` `{ signup, google, ephemeral, networks, defaultNetwork, passwordHelp }` | none |
| `GET /api/auth/me` | signed-in | — | `200` `{ user, org, role, orgs }`; `401` if signed out | none |
| `GET /api/auth/session` | public | — | `200` `{ me: Me \| null }` (returns `null` when signed out, never `401`) | none |
| `POST /api/auth/signup` | public | `{ email, name, password, orgName, code? }` | `201` `Me` + `Set-Cookie`; `400`/`403`/`409` | 20 / 60 min per IP |
| `POST /api/auth/signin` | public | `{ email, password }` | `200` `Me` + `Set-Cookie`; `401`/`429` | 20 / 10 min per IP; lockout 10 failures / 15 min per email+IP, 50 / 15 min per email |
| `POST /api/auth/signout` | public | — | `200` `{ ok: true }` (clears session cookie) | none |
| `POST /api/auth/password` | signed-in | `{ current?, next }` | `200` `{ ok: true }` (revokes other sessions); `400`/`401` | 10 / 15 min per user |
| `POST /api/auth/switch-org` | signed-in | `{ orgId }` | `200` `Me`; `401`/`403` | none |
| `POST /api/auth/invites/lookup` | public | `{ token }` | `200` invite summary (`email`, `orgName`, `role`, `expiresAt`); `400` | 20 / 10 min per IP |
| `POST /api/auth/invites/accept` | public / signed-in | `{ token, name?, password? }` | `201` (new user) or `200` (existing session) `Me`; `400`/`401`/`409` | 20 / 10 min per IP |
| `POST /api/auth/reset` | public | `{ token, password }` | `200` `Me` + `Set-Cookie`; `400` | 20 / 10 min per IP |
| `GET /api/auth/google/start` | public (or signed-in for `?link=1`) | Query: `invite?`, `code?`, `link?` | `302` redirect to Google OAuth + `SameSite=Lax` state cookie; `404` if Google unset | 30 / 10 min per IP |
| `GET /api/auth/google/callback` | public | Query: `code`, `state`, `error?` | `302` redirect to `/#/`, `/#/settings?linked=google`, or `/#/signin?error=...`; `404` if Google unset | none (gated by signed 10-min OAuth cookie) |

---

## Workspace & Team

All routes below require a valid session cookie (and `x-concord-org` on browser mutations).

| Route | Role | Request Body / Query | Response & Status | Throttle |
|---|---|---|---|---|
| `GET /api/org/members` | member | — | `200` `{ members, invites }` (`invites` is `[]` for non-owners) | none |
| `POST /api/org/invites` | owner | `{ email, role? }` (`"member"` \| `"owner"`) | `201` invite metadata + one-time `link`; `400`/`403` | none |
| `DELETE /api/org/invites/:inviteId` | owner | — | `200` `{ ok: true }`; `403`/`404` | none |
| `PATCH /api/org/members/:userId` | owner | `{ role }` (`"member"` \| `"owner"`) | `200` `{ ok: true }`; `400`/`403` | none |
| `DELETE /api/org/members/:userId` | self or owner | — | `200` `{ ok: true }` (member may leave if in >1 workspace; owner removes others); `400`/`403` | none |
| `PATCH /api/org` | owner | `{ name }` | `200` `Me`; `400`/`403` | none |
| `DELETE /api/org` | owner | `{ confirm }` (exact workspace name) | `200` `{ ok: true }` (deletes workspace DB and clears cookie); `400`/`403` | none |
| `GET /api/org/webhook` | owner | — | `200` webhook config (`url`, masked/configured status); `403` | none |
| `PUT /api/org/webhook` | owner | `{ url? }` (`""` clears webhook; must be public `https://`) | `200` webhook config (includes signing secret when newly set); `400`/`403` | none |
| `GET /api/org/settings` | member | — | `200` workspace settings (`requireSecondSigner`, etc.) | none |
| `PATCH /api/org/settings` | owner | `{ requireSecondSigner? }` | `200` updated workspace settings; `400`/`403` | none |

---

## Assets, Holdings, Events & Activity

| Route | Role | Request Body / Query | Response & Status | Throttle |
|---|---|---|---|---|
| `GET /api/overview` | member | Query: `network?` (`mainnet` \| `testnet`) | `200` workspace overview with asset summaries and open-break counts | none |
| `GET /api/lookup` | member | Query: `network` (required), `code` | `200` candidate Stellar assets matching `code`; `400`/`502` | 30 / 60 s per user |
| `POST /api/assets` | member | `{ network, asset, name?, ignore?, decimals?, fromLedger?, instructionWindowHours?, movementWindowHours?, registerMaxAgeDays? }` | `201` asset summary; `400`/`409`/`502` | 20 / 10 min per user |
| `GET /api/assets/:id` | member | — | `200` asset summary; `404` | none |
| `PATCH /api/assets/:id` | member | `{ name?, ignore?, instructionWindowHours?, movementWindowHours?, registerMaxAgeDays? }` | `200` updated asset summary; `400`/`404` | none |
| `DELETE /api/assets/:id` | owner | — | `200` `{ ok: true }`; `403`/`404` | none |
| `POST /api/assets/:id/archive` | owner | — | `200` archived asset summary; `403`/`404` | none |
| `POST /api/assets/:id/unarchive` | owner | — | `200` unarchived asset summary; `400`/`403`/`404` | 60 / 10 min per user (`sync`) |
| `POST /api/assets/:id/sync` | member | — | `200` sync result / asset summary; `404`/`502` | 60 / 10 min per user |
| `POST /api/assets/:id/rebuild` | member | — | `200` asset summary (queued rebuild); `404` | 20 / 10 min per user |
| `GET /api/assets/:id/holdings` | member | Query: `asOf?`, `limit?`, `offset?`, `after?`, `q?`, `sort?` | `200` full holdings list or paginated holdings page; `400`/`404` | none |
| `GET /api/activity` | member | Query: `asset?`, `limit?`, `before?` | `200` workspace activity log entries | none |
| `GET /api/assets/:id/events` | member | Query: `kind?`, `address?`, `limit?`, `before?` | `200` indexed on-chain events; `404` | none |

---

## Books & CSV Templates

| Route | Role | Request Body / Query | Response & Status | Throttle |
|---|---|---|---|---|
| `GET /api/templates/:kind` | member | Path: `register` \| `journal` \| `instructions` (optional `.csv`); Query: `example?` (`1` \| `true`) | `200` `text/csv` attachment; `404` | none |
| `GET /api/assets/:id/registers` | member | — | `200` list of imported registers; `404` | none |
| `POST /api/assets/:id/registers` | member | `{ csv, asOf, source?, reconcile? }` (up to 10 MiB) | `201` (new) or `200` (identical duplicate) `{ registerId, ..., run }`; `400`/`404`/`413` | 20 / 10 min per user (`reconcile`, when `reconcile !== false`) |
| `POST /api/assets/:id/registers/preview` | member | `{ csv, asOf, rows? }` | `200` parsed register preview & validation issues; `400`/`404` | none |
| `DELETE /api/assets/:id/registers/:registerId` | member | — | `200` `{ ok: true }`; `404` | none |
| `GET /api/assets/:id/journal` | member | Query: `limit?`, `before?` | `200` journal entries, newest first; `404` | none |
| `DELETE /api/assets/:id/journal` | member | — | `200` delete summary; `404` | none |
| `POST /api/assets/:id/journal` | member | `{ csv, mode?, allowPartial? }` (`mode`: `"merge"` \| `"replace"`, up to 10 MiB) | `201` journal import summary; `400`/`404`/`413` | none |
| `POST /api/assets/:id/journal/preview` | member | `{ csv, mode?, allowPartial?, rows? }` | `200` parsed journal preview & validation issues; `400`/`404` | none |
| `DELETE /api/assets/:id/journal/:entryRef` | member | — | `200` `{ ok: true }`; `404` | none |
| `POST /api/assets/:id/instructions` | member | `{ csv, mode? }` (`mode`: `"merge"` \| `"replace"`, up to 10 MiB) | `201` instructions import summary; `400`/`404`/`413` | none |
| `POST /api/assets/:id/instructions/preview` | member | `{ csv, mode?, rows? }` | `200` parsed instructions preview & validation issues; `400`/`404` | none |
| `DELETE /api/assets/:id/instructions/:instructionRef` | member | — | `200` `{ ok: true }`; `404` | none |

---

## Reconciliations, Corporate Actions, Controls & Notes

| Route | Role | Request Body / Query | Response & Status | Throttle |
|---|---|---|---|---|
| `GET /api/assets/:id/reconciliations` | member | — | `200` list of reconciliation runs; `404` | none |
| `POST /api/assets/:id/reconciliations` | member | Optional `{ registerId? }` | `201` reconciliation run with breaks; `400`/`404` | 20 / 10 min per user |
| `GET /api/reconciliations/:id` | member | — | `200` reconciliation run detail; `404` | none |
| `GET /api/reconciliations/:id/report` | member | — | `200` `text/html` printable reconciliation report; `404` | none |
| `GET /api/assets/:id/actions` | member | — | `200` corporate actions list; `404` | none |
| `POST /api/assets/:id/actions` | member | `ActionInput` (`type`, `recordTime`, ratio/rate fields) | `201` created corporate action; `400`/`404` | 20 / 10 min per user (`reconcile`) |
| `GET /api/actions/:id` | member | — | `200` corporate action detail & entitlements; `404` | none |
| `DELETE /api/actions/:id` | member | — | `200` `{ ok: true }`; `404` | none |
| `POST /api/actions/:id/reconcile` | member | — | `200` reconciled corporate action; `404` | 20 / 10 min per user (`reconcile`) |
| `POST /api/actions/:id/void` | member | `{ reason }` (non-empty string) | `200` voided corporate action; `400`/`404` | 20 / 10 min per user (`reconcile`) |
| `GET /api/assets/:id/controls` | member | — | `200` controls view (unmatched movements, instructions, breaks); `404` | none |
| `PUT /api/assets/:id/notes` | member | `{ scope, key, fingerprint, status, note }` | `200` saved sign-off note (author taken from session); `400`/`404` | none |
| `GET /api/assets/:id/breaks` | member | Query: `assignee?` (member `userId` or `"none"`) | `200` current breaks across scopes with sign-off and owner; `404` | none |
| `PUT /api/assets/:id/notes/assignee` | member | `{ scope, key, assigneeId? }` (`null` clears owner) | `200` updated break assignment; `400`/`404` | none |
| `GET /api/assets/:id/notes/history` | member | Query: `scope?`, `key?` | `200` chronological sign-off and assignment history; `404` | none |

---

## Audit Packs & Exports

| Route | Role | Request Body / Query | Response & Status | Throttle |
|---|---|---|---|---|
| `GET /api/assets/:id/audit-packs` | member | — | `200` list of archived audit packs (`id`, `sha256`, `bytesSha256`, period); `404` | none |
| `POST /api/assets/:id/audit-packs` | member | Optional `{ from?, to? }` (ISO date-time strings) | `201` archived audit pack summary; `400`/`404` | 20 / 10 min per user (`export`) |
| `GET /api/assets/:id/audit-packs/:packId` | member | — | `200` `application/json` attachment + `X-Concord-Pack-Sha256` & `X-Concord-Bytes-Sha256` headers; `404` | none |
| `POST /api/assets/:id/proofs/prepare` | member | — | `200` `{ status: "ready", xdr, signer, pack, … }` to sign, or `{ status: "refused", breaks }`; `400`/`404`/`502` | 20 / 10 min per user (`proofs`) |
| `POST /api/assets/:id/proofs` | member | `{ xdr }` (signed) | `200` `{ hash, status, pack }` with status `accepted`, `refused` or `pending`; `400`/`404`/`502` | 20 / 10 min per user (`proofs`) |
| `GET /api/assets/:id/export` | member | Query: `section?` (`events` or CSV section), `format?` (`csv` \| `ndjson` for `events`), `from?`, `to?`, `id?`, `download?` | `200` JSON audit pack (default), streamed CSV/NDJSON (`section=events`), or CSV section; `400`/`404` | none |

---

## Error Handling and Response Shape

All Concord API endpoints return JSON on errors with a consistent shape:

```json
{
  "error": "Human-readable explanation of what went wrong."
}
```

Errors are mapped centrally in `app.onError` (`services/api/src/api.ts`), alongside middleware checks for origin verification (`403`) and request body size limits (`413`).

### Error Status Mapping

| Error Class / Source | HTTP Status | Headers | Typical Message | Recommended Client Action |
|---|---|---|---|---|
| `Invalid`, `Rejected` | `400 Bad Request` | — | `"request body must be JSON"`, `"This invitation is no longer valid. Ask for a new one."`, `"This reset link is no longer valid."` | Fix the request payload, parameter, or expired token and retry. |
| `Unauthorized` | `401 Unauthorized` | — | `"Sign in to continue."`, `"Email or password is incorrect."`, `"Sign in as <email> to accept this invitation."` | Redirect the user to sign in (or prompt for credentials). |
| `Forbidden` | `403 Forbidden` | — | `"Only a workspace owner can do that."`, `"This request did not come from the Concord dashboard."`, `"Google has not verified this email address."` | Do not retry as-is; surface the permission/origin error to the user. |
| `NotFound` | `404 Not Found` | — | `"No such asset."`, `"No such reconciliation run."` | Confirm the resource ID exists in the active workspace. |
| `Conflict` | `409 Conflict` | — | `"An account with this email already exists."`, `"This tab is showing a different workspace. Reload it."` | Prompt the user to reload, switch workspaces, or sign in instead of signing up. |
| `bodyLimit` middleware | `413 Content Too Large` | — | `"That upload is too large."` | Reduce payload size (16 KiB on `/api/auth/*`, 10 MiB on CSV uploads, 128 KiB elsewhere). |
| `TooMany` | `429 Too Many Requests` | `Retry-After: <seconds>` | `"Too many requests. Try again in a moment."` | Wait for the number of seconds in `Retry-After` before retrying. |
| `ChainError` | `502 Bad Gateway` | — | Upstream Stellar RPC or Horizon error message | Retry with backoff; check configured RPC/Horizon endpoints if persistent. |
| Unhandled / unexpected error | `500 Internal Server Error` | — | `"Something went wrong on the server."` | Show a generic error and inspect server logs (internal details are logged server-side, never returned to callers). |

`HTTPException` instances from Hono return their own response directly (`err.getResponse()`).

### Example JSON Error Bodies

#### `400 Bad Request` (`Invalid` / `Rejected`)

```http
HTTP/1.1 400 Bad Request
Content-Type: application/json; charset=UTF-8

{
  "error": "This reset link is no longer valid."
}
```

#### `401 Unauthorized` (`Unauthorized`)

```http
HTTP/1.1 401 Unauthorized
Content-Type: application/json; charset=UTF-8

{
  "error": "Sign in to continue."
}
```

#### `403 Forbidden` (`Forbidden` / Origin Check)

```http
HTTP/1.1 403 Forbidden
Content-Type: application/json; charset=UTF-8

{
  "error": "This request did not come from the Concord dashboard."
}
```

#### `409 Conflict` (`Conflict`)

```http
HTTP/1.1 409 Conflict
Content-Type: application/json; charset=UTF-8

{
  "error": "This tab is showing a different workspace. Reload it.",
  "code": "different_workspace"
}
```

`code` is sent only with this error, so a client can tell it from other conflicts without reading the message.

#### `429 Too Many Requests` (`TooMany`)

```http
HTTP/1.1 429 Too Many Requests
Content-Type: application/json; charset=UTF-8
Retry-After: 42

{
  "error": "Too many requests. Try again in a moment."
}
```

#### `502 Bad Gateway` (`ChainError`)

```http
HTTP/1.1 502 Bad Gateway
Content-Type: application/json; charset=UTF-8

{
  "error": "Stellar RPC request failed."
}
```

#### `500 Internal Server Error` (Generic Fallback)

```http
HTTP/1.1 500 Internal Server Error
Content-Type: application/json; charset=UTF-8

{
  "error": "Something went wrong on the server."
}
```
