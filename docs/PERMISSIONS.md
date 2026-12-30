# Owner and Member Permission Matrix

Every workspace membership has one of two roles: **`owner`** or **`member`**. Role checks are enforced in `services/api/src/api.ts` via `owner(c)` (which throws `403 Forbidden` for members).

> **Notable member-level powers:** In addition to day-to-day reconciliation, **members** can watch new assets (`POST /api/assets`), edit asset metadata (`PATCH /api/assets/:id`), delete imported registers (`DELETE /api/assets/:id/registers/:registerId`), delete journal entries and instructions, set/assign break notes, create/reconcile/void/delete corporate actions, and leave the workspace themselves (`DELETE /api/org/members/:self`). Only unwatching/archiving/unarchiving assets and workspace/team administration require the `owner` role.

---

## Route-by-Route Permission Matrix

Audit-recorded actions write an entry to the workspace `activity` log (`logActivity` in `services/api/src/concord.ts`), queryable via `GET /api/activity`.

### Workspace & Team

| Method & Route | Action | Owner | Member | Audit-Recorded |
|---|---|---|---|---|
| `GET /api/org/members` | List members (pending `invites` included for owners only) | Yes | Yes *(no invites)* | No |
| `POST /api/org/invites` | Create invitation link (`member` or `owner`) | Yes | No (`403`) | No |
| `DELETE /api/org/invites/:inviteId` | Withdraw pending invitation | Yes | No (`403`) | No |
| `PATCH /api/org/members/:userId` | Change a member's role | Yes | No (`403`) | No |
| `DELETE /api/org/members/:userId` | Remove another member | Yes | No (`403`) | No |
| `DELETE /api/org/members/:self` | Leave the workspace (self-removal) | Yes *(unless last owner)* | Yes | No |
| `PATCH /api/org` | Rename workspace | Yes | No (`403`) | No |
| `DELETE /api/org` | Delete workspace | Yes | No (`403`) | No |
| `GET /api/org/webhook` | Read webhook configuration | Yes | No (`403`) | No |
| `PUT /api/org/webhook` | Set or clear webhook URL | Yes | No (`403`) | No |
| `GET /api/org/settings` | Read workspace settings | Yes | Yes | No |
| `PATCH /api/org/settings` | Update workspace settings | Yes | No (`403`) | No |

### Assets & Indexing

| Method & Route | Action | Owner | Member | Audit-Recorded |
|---|---|---|---|---|
| `GET /api/overview` | Workspace overview | Yes | Yes | No |
| `GET /api/lookup` | Look up Stellar asset metadata | Yes | Yes | No |
| `POST /api/assets` | Watch a new asset | Yes | Yes | Yes (`asset.watch`) |
| `GET /api/assets/:id` | Read asset summary | Yes | Yes | No |
| `PATCH /api/assets/:id` | Update asset settings/metadata | Yes | Yes | No |
| `DELETE /api/assets/:id` | Unwatch / delete asset | Yes | No (`403`) | Yes (`asset.unwatch`) |
| `POST /api/assets/:id/archive` | Archive asset | Yes | No (`403`) | No |
| `POST /api/assets/:id/unarchive` | Unarchive asset | Yes | No (`403`) | No |
| `POST /api/assets/:id/sync` | Trigger manual chain sync | Yes | Yes | No |
| `POST /api/assets/:id/rebuild` | Rebuild asset holdings from chain | Yes | Yes | Yes (`asset.rebuild`) |
| `GET /api/assets/:id/holdings` | Read on-chain holdings | Yes | Yes | No |
| `GET /api/assets/:id/events` | Read indexed chain events | Yes | Yes | No |
| `GET /api/activity` | Read workspace activity log | Yes | Yes | No |

### Registers, Journals & Instructions

| Method & Route | Action | Owner | Member | Audit-Recorded |
|---|---|---|---|---|
| `GET /api/templates/:kind` | Download CSV template | Yes | Yes | No |
| `GET /api/assets/:id/registers` | List imported registers | Yes | Yes | No |
| `POST /api/assets/:id/registers` | Import a register CSV | Yes | Yes | Yes (`register.import`) |
| `POST /api/assets/:id/registers/preview` | Preview register CSV | Yes | Yes | No |
| `DELETE /api/assets/:id/registers/:registerId` | Delete an imported register | Yes | Yes | Yes (`register.delete`) |
| `GET /api/assets/:id/journal` | List journal entries | Yes | Yes | No |
| `POST /api/assets/:id/journal` | Import journal CSV | Yes | Yes | Yes (`journal.import`) |
| `POST /api/assets/:id/journal/preview` | Preview journal CSV | Yes | Yes | No |
| `DELETE /api/assets/:id/journal` | Delete every journal entry | Yes | Yes | Yes (`journal.delete`) |
| `DELETE /api/assets/:id/journal/:entryRef` | Delete a journal entry | Yes | Yes | Yes (`journal.delete`) |
| `POST /api/assets/:id/instructions` | Import instructions CSV | Yes | Yes | Yes (`instructions.import`) |
| `POST /api/assets/:id/instructions/preview` | Preview instructions CSV | Yes | Yes | No |
| `DELETE /api/assets/:id/instructions/:instructionRef` | Delete an instruction | Yes | Yes | Yes (`instruction.delete`) |

### Reconciliations, Breaks, Notes & Exports

| Method & Route | Action | Owner | Member | Audit-Recorded |
|---|---|---|---|---|
| `GET /api/assets/:id/reconciliations` | List reconciliation runs | Yes | Yes | No |
| `POST /api/assets/:id/reconciliations` | Run reconciliation | Yes | Yes | No |
| `GET /api/reconciliations/:id` | Read reconciliation run | Yes | Yes | No |
| `GET /api/reconciliations/:id/report` | Download reconciliation report | Yes | Yes | No |
| `GET /api/assets/:id/breaks` | List breaks (optional assignee filter) | Yes | Yes | No |
| `PUT /api/assets/:id/notes` | Set break note / status / sign-off | Yes | Yes | Yes (`note.set`) |
| `PUT /api/assets/:id/notes/assignee` | Assign or unassign a break | Yes | Yes | Yes (`break.assign`) |
| `GET /api/assets/:id/notes/history` | Read note history | Yes | Yes | No |
| `GET /api/assets/:id/controls` | Read controls log | Yes | Yes | No |
| `GET /api/assets/:id/audit-packs` | List audit packs | Yes | Yes | No |
| `POST /api/assets/:id/audit-packs` | Generate audit pack | Yes | Yes | No |
| `GET /api/assets/:id/audit-packs/:packId` | Download audit pack | Yes | Yes | No |
| `POST /api/assets/:id/proofs/prepare` | Check the register on Stellar and prepare a proof | Yes | Yes | No |
| `POST /api/assets/:id/proofs` | Send a proof signed by the asset's admin | Yes | Yes | No |
| `GET /api/assets/:id/export` | Export workspace data | Yes | Yes | No |

### Corporate Actions

| Method & Route | Action | Owner | Member | Audit-Recorded |
|---|---|---|---|---|
| `GET /api/assets/:id/actions` | List corporate actions | Yes | Yes | No |
| `POST /api/assets/:id/actions` | Create corporate action | Yes | Yes | Yes (`action.create`) |
| `GET /api/actions/:id` | Read corporate action | Yes | Yes | No |
| `DELETE /api/actions/:id` | Delete corporate action | Yes | Yes | No |
| `POST /api/actions/:id/reconcile` | Reconcile corporate action | Yes | Yes | No |
| `POST /api/actions/:id/void` | Void corporate action | Yes | Yes | Yes (`action.void`) |
