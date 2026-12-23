# How server errors reach the dashboard

Every error the API returns has the same shape, `{ "error": "<sentence>" }`, and the dashboard shows
that sentence. This page maps each status the server can send to the server code that sends it and
to what a person sees, so a new screen or route handles errors the same way as the rest.

Sources: `services/api/src/api.ts` (`app.onError`, the origin and body-size middleware, the workspace
guard), `services/api/src/auth.ts` and `auth-api.ts`, and on the web side `apps/web/src/api.ts`
(`ApiError`, `failure()`), `apps/web/src/ui.tsx` (`useAction`, `ErrorNote`) and
`apps/web/src/session.tsx` (`SessionProvider`).

## The path from the server to the screen

1. A route throws one of the server's error classes. `app.onError` turns it into a status and
   `{ error: err.message }`.
2. `api()` (or `download()`) in `apps/web/src/api.ts` sees `!res.ok` and throws an `ApiError` whose
   `message` is the server's `error` text and whose `status` is the HTTP status. When the body has no
   `error`, the message is `Request failed (<status>)` (`Download failed (<status>)` for downloads).
3. The screen shows `message`. Actions run through `useAction`, which keeps `e.message` in `error`;
   the screen renders it with `ErrorNote`, an inline `role="alert"` paragraph next to the control
   that failed. Loads that fail render their message the same way.

No screen branches on the status code. Two errors have behaviour of their own: the 401 event and the
`different_workspace` conflict, both below.

## Status table

| Status | Server class (where) | Example message | What the dashboard does |
|---|---|---|---|
| 400 | `Invalid` (`concord.ts`), `Rejected` (`auth.ts`) | "Enter a valid email address." | Inline `ErrorNote` with the message |
| 401 | `Unauthorized` (`api.ts` workspace guard, `auth.ts`, `auth-api.ts`) | "Sign in to continue." | On a session-protected call: the global sign-out event (see below). On a credential call such as sign-in: inline `ErrorNote` only |
| 403 | `Forbidden` (`api.ts` `owner()`, `auth.ts`); the origin guard in `api.ts` | "Only a workspace owner can do that." / "This request did not come from the Concord dashboard." | Inline `ErrorNote` |
| 404 | `NotFound` (`concord.ts`); unknown `/api/*` path | "asset FUND is not watched" / "not found" | Inline `ErrorNote` |
| 409 | `Conflict` (`api.ts` workspace guard, `auth.ts`) | "This tab is showing a different workspace. Reload it." / "An account with this email already exists. Sign in instead." | Inline `ErrorNote`. `different_workspace` also brings up the reload banner (see below) |
| 413 | body-size limit in `api.ts` (`tooLarge`) | "That upload is too large." | Inline `ErrorNote` |
| 429 | `TooMany` (`security.ts`, thrown by the rate limiters in `api.ts` and `auth-api.ts`) | "Too many attempts. Try again in 40 seconds." | Inline `ErrorNote`; the wait is in the sentence (see below) |
| 500 | anything else | "Something went wrong on the server." | Inline `ErrorNote`; the real error is only in the server log |
| 502 | `ChainError` (`chain.ts`) | A failure of Horizon or Stellar RPC, worded for the dashboard | Inline `ErrorNote` |
| 0 (no response) | none: `fetch` itself failed | "The Concord server is not reachable. Check your connection and try again." | Inline `ErrorNote` |
| 2xx with a body that is not JSON | none | "The server sent an unexpected response." | Inline `ErrorNote` |

`HTTPException`s from Hono pass through with their own response; today none of the routes raise one.

## 401: the global sign-out event

`failure()` in `apps/web/src/api.ts` dispatches the `concord:unauthorized` window event
(`UNAUTHORIZED`) when a response is 401 **and** the call was session-protected: any path outside
`/auth/`, plus `/auth/me` and `/auth/session`. `SessionProvider` listens for it, clears the shown
workspace (`showOrg(undefined)`) and sets the member to `null`, so every screen drops back to the
signed-out view at once, wherever the call came from.

Sign-off notes and corporate action forms being typed at that moment are kept in the tab's
`sessionStorage` (`drafts.ts`) and restored when the same person signs in again. An explicit sign-out,
here or in another tab, deletes them, and so does a different person signing in.

A 401 from a credential endpoint (a wrong password at sign-in, accepting an invitation as the wrong
person) does not sign anyone out: it only shows its message inline.

## 409 and `x-concord-org`: the stale-tab guard

Every request carries `x-concord-org` with the id of the workspace the tab is showing (`showOrg`,
set by `SessionProvider` from the session). The server's workspace guard in `api.ts` compares it
with the session's workspace:

- **Different workspace:** the person switched workspace in another tab, so this tab would act on a
  workspace it is not showing. 409, "This tab is showing a different workspace. Reload it.", with
  `code: "different_workspace"`.
- **Missing on a browser write:** a state-changing request from a browser (it sends
  `Sec-Fetch-Site`) without the header. 409, "This browser tab is missing its workspace context.
  Reload it."

An open tab normally follows a switch by itself (see below), so the first of these is left for a
browser without `BroadcastChannel` and for the moment before the news arrives.

Nothing is changed in either case. For the first, `failure()` dispatches `concord:different-workspace`
(`DIFFERENT_WORKSPACE`), unless the tab has moved to another workspace since the call was made. The
shell then shows one banner with a Reload button, makes the page behind it inert and stops polling.
Reload asks `/auth/session` again and shows the workspace it names. The second is shown inline. Other 409s come from sign-up and account
linking, when an email or Google account is already taken.

## Other tabs: `concord-session`

Tabs of one browser share the session cookie, so a sign-out or a workspace switch in one changes all
of them. `SessionProvider` (`session.tsx`) tells the others over `BroadcastChannel("concord-session")`:

- `signout`: every other tab shows sign-in at once. Also sent when the workspace or account is deleted.
- `switch-org`: every other signed-in tab asks `/auth/session` and shows the workspace it names.

A message carries no names or ids, and a tab never sends one in answer to another. An expired session
is not announced: each tab finds out from its own next 401. Without `BroadcastChannel` nothing is
sent, and the 401 event and the stale-tab guard above still apply.

## 429 and `retry-after`

The rate limiters throw `TooMany(seconds)`. The server sends 429 with a `retry-after` header in
seconds and a sentence that already contains the wait ("Try again in 40 seconds.", or minutes for
longer waits). The dashboard shows the sentence and does not read the header or retry on its own;
an API client that is not the dashboard should honour `retry-after`.

## Which messages are safe to show as they are

- **All 4xx messages** are sentences written in the server code for the person using the dashboard
  (`Invalid`, `Rejected`, `Unauthorized`, `Forbidden`, `NotFound`, `Conflict`, `TooMany`, the size
  and origin guards). They never contain secrets or internals, and the dashboard shows them verbatim.
- **500** is always replaced by "Something went wrong on the server." before it leaves the server;
  the original error is only logged. Never show a 500's detail.
- **502** messages are written for the dashboard too (`ChainError` is documented as "safe for
  display"), but some wrap text from the data source itself, for example
  `Stellar RPC <method>: <the RPC's own message>`. They are shown verbatim; treat the part after the
  colon as the provider's words, not Concord's.
- **Client-side messages** (status 0, unexpected response, `Request failed (<status>)`) are written in
  `apps/web/src/api.ts`.

When you add a route, throw one of the classes above with a sentence meant for the person reading
it, and let `useAction` and `ErrorNote` show it. Do not branch on status codes in a screen; if a new
status needs global handling, add it to `failure()` next to the 401 event.
