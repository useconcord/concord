# Authentication, Sessions, and Cookies

Contributor overview of how Concord authenticates users, binds sessions to workspaces, and manages cookies. All data lives in `control.db` (`services/api/src/schema.ts`).

---

## Password Hashing (`services/api/src/security.ts`)

- **Algorithm & default cost:** `scrypt` with `N = 2^15` (`32768`), `r = 8`, `p = 3` ([`DEFAULT_COST`](../services/api/src/security.ts#L27)). Parameters are encoded in each stored hash (`scrypt$N$r$p$salt$key`), so existing hashes keep verifying if `CONCORD_PASSWORD_COST` changes.
- **Length bounds:** `10` to `200` characters ([`PASSWORD_MIN`](../services/api/src/security.ts#L29), [`PASSWORD_MAX`](../services/api/src/security.ts#L30)).
- **NFKC normalization:** Every password is normalized with `password.normalize("NFKC")` before hashing or verifying ([`services/api/src/security.ts#L54`](../services/api/src/security.ts#L54)) so visually identical Unicode sequences produce the same key.
- **Concurrency cap:** At most `2` scrypt jobs run concurrently ([`SLOTS = 2`](../services/api/src/security.ts#L34)); additional sign-ins queue so a burst cannot starve Node's libuv thread pool.

---

## Sessions and Workspace Binding (`services/api/src/auth.ts`, `services/api/src/schema.ts`)

- **Opaque hashed tokens:** Each session issues 32 random bytes (`newToken`); only `sha256(token)` is stored in `sessions.token_hash`.
- **Lifetimes:**
  - **Absolute lifetime:** 30 days ([`SESSION_LIFE_MS = 30 * DAY`](../services/api/src/auth.ts#L38)).
  - **Idle timeout:** 7 days since `last_seen_at` ([`SESSION_IDLE_MS = 7 * DAY`](../services/api/src/auth.ts#L39), checked at [`services/api/src/auth.ts#L295`](../services/api/src/auth.ts#L295)).
  - **Activity refresh:** `last_seen_at` is updated lazily (every 10 minutes) rather than on every request to avoid write amplification on SQLite.
- **One active workspace per session:** A session row stores `(user_id, org_id)`. Every workspace API request resolves `c.var.ws` from `session.org.id` (`services/api/src/api.ts`), and browser mutations also verify the `x-concord-org` header matches `session.org.id` (returning `409 Conflict` if a tab is stale). Switching workspaces (`POST /api/auth/switch`) updates `sessions.org_id`.
- **The `memberships` foreign-key trick:** `sessions` references `memberships(org_id, user_id)` with `ON DELETE CASCADE` (`services/api/src/schema.ts`). Removing a member from a workspace or deleting a workspace automatically invalidates any session bound to that `(org_id, user_id)` pair at the database layer — no stale session can ever access a workspace the user no longer belongs to.

---

## Cookies and the `__Host-` Rule (`services/api/src/auth-api.ts`)

Whether `Secure` and the `__Host-` prefix are used depends on `options.publicUrl.startsWith("https://")` ([`services/api/src/auth-api.ts#L79-L81`](../services/api/src/auth-api.ts#L79-L81)):

| Cookie | Name (HTTPS) | Name (HTTP) | Flags | Purpose |
|---|---|---|---|---|
| Session | `__Host-concord_session` ([L81](../services/api/src/auth-api.ts#L81)) | `concord_session` | `HttpOnly`, `Secure` (HTTPS), `SameSite=Strict`, `Path=/` | Authenticates API requests |
| Google OAuth state | `__Host-concord_oauth` ([L138](../services/api/src/auth-api.ts#L138)) | `concord_oauth` | `HttpOnly`, `Secure` (HTTPS), `SameSite=Lax`, `Path=/`, `Max-Age=600` | Carries HMAC-signed `state`, `nonce`, and PKCE `verifier` across the Google redirect |

- **Why `__Host-`:** Browsers enforce that `__Host-` cookies must have `Secure`, `Path=/`, and **no `Domain` attribute**. This prevents a compromised sibling subdomain from planting a cookie of the same name onto Concord's origin.
- **Sign-out deletion:** `POST /api/auth/signout` clears the session cookie with matching `Path=/` and `Secure` attributes (`Max-Age=0`) so browsers reliably remove `__Host-concord_session`.
