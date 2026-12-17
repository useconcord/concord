# Adding an API Call and Keeping Web Types in Sync

The dashboard (`apps/web`) does not import server types from `services/api`. Instead, response interfaces (`Run`, `RunSummary`, `Action`, `Break`, `AssetSummary`, etc.) are hand-maintained in [`apps/web/src/api.ts`](../../apps/web/src/api.ts).

> **Rule:** `apps/web/src/api.ts` is the **only** place in the dashboard that talks to the server. All components and tabs must call `api<T>(path, options)` from `apps/web/src/api.ts` rather than calling `fetch()` directly, so `x-concord-org`, `Cache-Control`, `ApiError` parsing, and `401` session-expiry handling apply uniformly.

---

## Procedure for Adding or Changing an Endpoint

1. **Add or update the server route** in `services/api/src/api.ts` (or `auth-api.ts`) and verify its JSON return shape in `services/api/src/concord.ts` / `auth.ts`.
2. **Update `apps/web/src/api.ts`** to add or update the corresponding TypeScript interface (`export interface ...`) matching every field name, optionality, and nullability (`| null` vs `| undefined`) returned by the server.
3. **Call `api<T>()` from your component or hook:**
   ```ts
   const runs = await api<RunSummary[]>(`/assets/${asset.id}/reconciliations`);
   ```
4. **Write a unit test** in `apps/web/src/` mocking `api` (via `vi.mock("./api", ...)` or a `mockApi` helper) with fixtures that match the exact server JSON shape, and run `pnpm --filter @concord/web test && pnpm --filter @concord/web build`.

---

## Known Type Drift

Because interfaces in `apps/web/src/api.ts` are copied by hand, several fields returned by the server are currently omitted or simplified in `apps/web/src/api.ts`:

| Web Interface (`apps/web/src/api.ts`) | Drifted / Missing Fields on Server |
|---|---|
| `Run.movement` | Server returns `matches` (matched journal ref, event ID, tx hash, and `by: "tx_hash" \| "attributes"`), which is omitted from `Run.movement`. |
| `RunSummary` | Server includes `summary` breakdown fields on run summaries that are not yet declared on `RunSummary`. |
| `Action.snapshot` | Server returns `holders` (record-date holder addresses and units), whereas `Action.snapshot` only declares `{ ledger, takenAt, holderCount }`. |
| `Break` | Server-side sign-off history / assignee metadata can evolve independently of `Break` in `apps/web/src/api.ts` unless updated together. |

---

## Review Checklist Item

Until shared API types are extracted into a common package (or generated from a schema), every PR that modifies a server route's response shape should verify:

- [ ] Any added, renamed, or nullable field in `services/api/src/{api,auth-api,concord,auth}.ts` is reflected in `apps/web/src/api.ts`.
- [ ] No component calls `fetch()` directly — all server calls go through `api<T>()` in `apps/web/src/api.ts`.
- [ ] `pnpm --filter @concord/web typecheck` passes with no `as any` casts hiding shape mismatches.
