# Workspace Invitations — End-to-End Flow

Concord uses **link-only** invitations: it does not send email. A workspace owner creates an invitation, receives a one-time URL (`<CONCORD_PUBLIC_URL>/#/invite/<token>`), and shares it directly with the invitee.

---

## Key Rules

- **Link-only, shown once:** Only `sha256(token)` is stored in `invites.token_hash` (`services/api/src/auth.ts`). The raw token is returned only in the `201 Created` response to `POST /api/org/invites` and cannot be retrieved again from `GET /api/org/members`.
- **7-day expiry:** Every invitation expires 7 days after creation (`INVITE_LIFE_MS`).
- **New link replaces the old one:** Creating a new invitation for an email that already has a pending invitation in the same workspace deletes the previous unaccepted invitation first. The old link immediately becomes invalid.
- **Pending cap:** A workspace can hold at most `CONCORD_MAX_INVITES` (default `100`) pending, non-expired invitations at once. Accepting, expiring, or withdrawing an invitation frees a slot.
- **Already a member:** Inviting an email that is already a member of the workspace is rejected (`400`, `"That person is already in this workspace."`).
- **Owner-role invites:** Invitations default to `role: "member"`, but an owner (or an operator using the CLI) can pass `role: "owner"` to admit the invitee directly as a workspace owner. Only workspace owners can create, list, or withdraw invitations.
- **Existing accounts must sign in as the invited address:** A link alone never adds a password to, or opens, an existing account. If `hasAccount` is `true`, the invitee must have an active session for that exact email address before `POST /api/auth/invites/accept` will admit them.
- **Google sign-in acceptance:** Starting Google OAuth with `?invite=<token>` accepts the invitation only when Google returns `email_verified: true` **and** the verified Google email matches the invited email (case-insensitive).

---

## End-to-End Flow

```mermaid
flowchart TD
    A["Owner calls POST /api/org/invites\n{ email, role: 'member' | 'owner' }"] --> B["Deletes any prior unaccepted invite\nfor (org_id, email); enforces CONCORD_MAX_INVITES"]
    B --> C["Stores sha256(token), 7-day expires_at\nReturns 201 with one-time link"]
    C --> D["Invitee opens /#/invite/<token>\nClient calls POST /api/auth/invites/lookup"]
    D --> E{"Pending & unexpired?"}
    E -- No --> F["400 Rejected:\n'This invitation is no longer valid.\nAsk for a new one.'"]
    E -- Yes --> G["200 { org, email, role, hasAccount }"]
    G --> H{"How does invitee accept?"}

    H -- "Password (new account)" --> I["POST /api/auth/invites/accept\n{ token, name, password }"]
    I --> J["Creates user + password credential\nMarks accepted_at, inserts membership\n200 + session cookie"]

    H -- "Password (existing account)" --> K{"Signed in as\ninvited email?"}
    K -- No --> L["401 Unauthorized:\n'Sign in as <email> to accept\nthis invitation.'"]
    K -- Yes --> M["Marks accepted_at, inserts membership\n200 + session switched to org"]

    H -- "Google OAuth\n/api/auth/google/start?invite=<token>" --> N{"email_verified &&\nemail matches invite?"}
    N -- "Not verified" --> O["403 Forbidden:\n'Google has not verified this email address.'"]
    N -- "Email has password\naccount (unlinked)" --> P["409 Conflict:\nSign in with password, then connect Google"]
    N -- "Email mismatch" --> Q["Invite ignored;\nproceeds as normal Google sign-in"]
    N -- "Verified & matched" --> R["Links/creates Google user (bypasses signup code)\nMarks accepted_at, inserts membership"]
```

---

## Invitation States and API Responses

All public invite endpoints (`POST /api/auth/invites/lookup` and `POST /api/auth/invites/accept`) are rate-limited per IP (20 requests per 10 minutes).

| State | Database Condition | Listed in `GET /api/org/members`? | Counts toward `CONCORD_MAX_INVITES`? | `POST /api/auth/invites/lookup` | `POST /api/auth/invites/accept` |
|---|---|---|---|---|---|
| **Pending** | `accepted_at IS NULL` and `expires_at > now` | Yes (owners only; token omitted) | Yes | `200` `{ org, email, role, hasAccount }` | `200` (admits user with `invite.role`), or `401` if `hasAccount` is true and caller is not signed in as `invite.email`, or `409` on concurrent account creation |
| **Accepted** | `accepted_at IS NOT NULL` | No | No | `400` `"This invitation is no longer valid. Ask for a new one."` | `400` `"This invitation is no longer valid. Ask for a new one."` |
| **Expired** | `accepted_at IS NULL` and `expires_at <= now` | No (purged by `purgeExpired()`) | No | `400` `"This invitation is no longer valid. Ask for a new one."` | `400` `"This invitation is no longer valid. Ask for a new one."` |
| **Withdrawn** | Row deleted via `DELETE /api/org/invites/:inviteId` (or replaced by a newer invite for the same email) | No | No | `400` `"This invitation is no longer valid. Ask for a new one."` | `400` `"This invitation is no longer valid. Ask for a new one."` |

---

## Owner-Role Invitations

- Pass `"role": "owner"` in `POST /api/org/invites` to grant full workspace owner privileges upon acceptance (any other value or omitted `role` defaults to `"member"`).
- When accepted, `admit()` writes the membership with `invite.role` (`"owner"` or `"member"`), giving the new owner immediate access to team management, workspace settings, and further invitations.
- For operator recovery when no owner can sign in, `Auth.createInviteAs(orgId, email, "owner")` creates an owner-role invitation without requiring an active owner session.
