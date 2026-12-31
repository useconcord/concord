# Rate Limits and Lockouts Reference

Concord enforces fixed-window rate limits and sign-in lockouts using an in-memory `RateLimiter` (`services/api/src/security.ts`).

- **In-memory only:** All counters live in process memory and **reset on server restart**. Expired windows are swept every 60 seconds (or eagerly past 50,000 live keys).
- **What `429 Too Many Requests` means:** When a limit or lockout is exceeded, Concord responds with HTTP `429`, a `Retry-After` header (seconds until the current window resets), and `{ "error": "..." }`. Clients should wait at least `Retry-After` seconds before retrying.
- **IP attribution:** IP-keyed limits use `clientIp(c, trustProxyHops)` (`services/api/src/auth-api.ts`). Behind a reverse proxy, set `CONCORD_TRUST_PROXY` to the exact number of trusted proxy hops so users do not share a single IP bucket.

---

## Rate Limits and Lockouts

| Action / Route | Key | Limit | Window | Notes / Source |
|---|---|---|---|---|
| Sign-up (`POST /api/auth/signup`) | `signup:<ip>` | 20 | 60 min | Per client IP (`services/api/src/auth-api.ts`) |
| Sign-in attempts (`POST /api/auth/signin`) | `signin:<ip>` | 20 | 10 min | Per client IP (`services/api/src/auth-api.ts`) |
| Failed sign-ins (per email + IP) | `fail:<email>:<ip>` | 10 | 15 min | Lockout after 10 wrong passwords from one IP; cleared on successful sign-in (`SIGNIN_FAILURES_PER_ADDRESS`) |
| Failed sign-ins (per email, any IP) | `fail:<email>` | 50 | 15 min | Distributed lockout cap per email across all IPs (`SIGNIN_FAILURES_PER_EMAIL`) |
| Password change (`POST /api/auth/password`) | `password:<userId>` | 10 | 15 min | Per authenticated user (`services/api/src/auth-api.ts`) |
| Invitation lookup & accept (`POST /api/auth/invites/lookup`, `/accept`) | `invite:<ip>` | 20 | 10 min | Shared per-IP bucket for lookup + accept (`services/api/src/auth-api.ts`) |
| Password reset (`POST /api/auth/reset`) | `reset:<ip>` | 20 | 10 min | Per client IP (`services/api/src/auth-api.ts`) |
| Google OAuth start (`GET /api/auth/google/start`) | `google:<ip>` | 30 | 10 min | Per client IP (`services/api/src/auth-api.ts`) |
| Asset lookup (`GET /api/lookup`) | `lookup:<userId>` | 30 | 1 min | Per authenticated user (`services/api/src/api.ts`) |
| Watch asset (`POST /api/assets`) | `watch:<userId>` | 20 | 10 min | Per authenticated user (`services/api/src/api.ts`) |
| Manual chain sync (`POST /api/assets/:id/sync`) | `sync:<userId>` | 60 | 10 min | Per authenticated user (`services/api/src/api.ts`) |
| Rebuild holdings (`POST /api/assets/:id/rebuild`) | `rebuild:<userId>` | 20 | 10 min | Per authenticated user (`services/api/src/api.ts`) |
| Reconciliation & corporate-action runs (`POST /reconciliations`, `/registers`, `/actions`, `/actions/:id/reconcile`, `/void`) | `reconcile:<userId>` | 20 | 10 min | Shared per-user bucket (`services/api/src/api.ts`) |
| Audit pack generation (`POST /api/assets/:id/audit-packs`) | `export:<userId>` | 20 | 10 min | Per authenticated user (`services/api/src/api.ts`) |
| Register proofs (`POST /api/assets/:id/proofs/prepare`, `/proofs`) | `proofs:<userId>` | 20 | 10 min | Shared per-user bucket (`services/api/src/api.ts`) |
| Proof lookup (`GET /api/proofs/:asset/:pack`) | `proofs:<ip>` | 60 | 10 min | Per client IP (`services/api/src/api.ts`) |
