# Changelog

All notable changes to Concord are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions, once
they exist, will follow [Semantic Versioning](https://semver.org/). There are no tagged
releases yet, so everything sits under **Unreleased** until the first tag.

## How entries are made

Commit messages already follow Conventional Commits with the package as scope
(`CONTRIBUTING.md`, "Making a change"). Types map to sections like this:

| Commit type | Changelog section |
|---|---|
| `feat` | Added |
| `fix` | Fixed |
| change in behaviour of an existing feature | Changed |
| removal, or notice of one | Removed / Deprecated |
| security-relevant fix | Security |
| `docs`, `build`, `test`, `chore` | Usually omitted |

Two kinds of change are **always** listed, whatever the commit type:

- **User-visible changes** — anything a person at the dashboard, the CLI or the HTTP API can
  notice, including changed wording of errors and reports.
- **Schema changes** — any new entry in `CONTROL_MIGRATIONS` or `ORG_MIGRATIONS`
  (`services/api/src/schema.ts`). Migrations are append-only and run on open, so a schema
  entry tells an operator a deploy will touch their databases; the entry names the tables.

A `docs`-only or internal refactoring commit does not need an entry. When in doubt, write one.

## [Unreleased]

Everything to date; Concord's history begins 2026-10 with the commits below.

### Changed

- `unwatch` and `org-delete` now require `--yes` (or a TTY prompt) before deleting anything
  and support `--dry-run` to print the counts of events, registers, runs and notes that would
  be removed; without `--yes` nothing is deleted and the command exits with code 1 (#558).

### Fixed

- An amount with a very long run of zeros no longer stalls the server while a register is imported;
  a 200 KB value took 48 seconds to refuse.
- The CLI answers an unknown flag, or a flag missing its value, with one line that names the
  flag, suggests the closest known one and points to `concord --help`, instead of Node's raw
  parser message (#581).
- Register imports reject as-of times more than five minutes in the future (#100).
- Choosing the other network while an asset page is open now switches to it and returns to the
  overview. Before, the switcher jumped back to the asset's network and the overview opened on
  the network you had just left (#874).
- The dashboard no longer waits forever on a request that hangs. A call fails with "The Concord
  server did not answer in time" after 30 seconds (5 minutes for a register, journal or
  instructions upload), a read that never got through is tried once more, and writes are never
  repeated (#836).
- A tab left on the old workspace after a switch in another tab says so in one banner with a Reload
  button and stops polling, instead of repeating a small error with no way out. The API's 409 for it
  now carries `code: "different_workspace"` (#830).

### Added

- A Stellar contract, `contracts/register-proof`, that records an audit pack only if every
  register line matches the live on-chain balance, with a testnet demo: `pnpm demo:proof`.
- An audit pack can be published to that contract from an asset's **Audit export** tab or the API.
  Concord checks the register on Stellar and the asset's admin signs in the Varial wallet (formerly
  Freighter); a register that does not match is refused, naming each holder with both figures.
  Testnet assets only.
- A public proof page (`#/proof/ASSET/DIGEST`) shows what Stellar recorded for an audit pack and
  compares it with the auditor's own copy in their browser. No account is needed.
- Release tags publish a `linux/amd64` + `linux/arm64` container image to `ghcr.io/useconcord/concord` with OCI labels, an SBOM and a provenance attestation.
- A sign-off note or corporate action you were typing when your session expired is back in its form
  after you sign in again (#834). Drafts stay in that browser tab, are deleted when you save, cancel
  the action form or sign out, and are never shown to another person who signs in.
- The Reconciliation tab lists the loaded journal entries with their matched status, deletes one or
  all of them, and says how many entries the last import overwrote. The API gains
  `GET /api/assets/:id/journal` and `DELETE /api/assets/:id/journal` (#824).
- Links to a finding (#798): the dashboard keeps the selected reconciliation run, corporate action,
  expanded break and position filters in the address, so a copied link reopens the same view. Back
  leaves the view instead of stepping through selections. See
  [`docs/web-routes.md`](./docs/web-routes.md#linking-to-a-run-an-action-or-a-break).
- Reconciliation breaks show their age in days beside the first-seen date, counted to the run's as-of
  time and tinted from 3 and 7 days, and the list can be sorted by age (#794).
- A guide to reviewing and signing off breaks, [`docs/reviewing-breaks.md`](./docs/reviewing-breaks.md):
  what each break type means, its usual causes and what to do first, and which status to choose.
  The sign-off panel on the dashboard now links to it.
- Tagged releases (#909): pushing a `vX.Y.Z` tag runs `.github/workflows/release.yml`, which refuses a
  tag that differs from the `version` in the four `package.json` files, runs the build, type check and tests,
  and publishes a GitHub Release with the dashboard archive, a `SHA256SUMS` file and notes grouped by
  Conventional Commit type. `scripts/release.mts` holds the checks and the notes; see "Verifying a release" in
  `SECURITY.md`.
- Trends on the Reconciliation tab (#833): open breaks, supply difference and units on chain across
  an asset's runs, each with a text description and a table of its values.
- Archive a generated audit pack (#580): `POST /api/assets/:id/audit-packs` stores the pack's
  exact JSON bytes (compressed) with its digest, period, author and time;
  `GET /api/assets/:id/audit-packs` lists them and `GET /api/assets/:id/audit-packs/:packId`
  downloads the bytes unchanged. Archived packs are never updated. Schema: `ORG_MIGRATIONS`
  entry 17 adds the `audit_packs` table.
- Signing out or switching workspace in one browser tab now updates the other open tabs at once (#831),
  instead of leaving them on old data until their next request failed.
- A workspace activity log (#579): watching, unwatching and rebuilding an asset, register,
  journal and instruction imports and deletions, corporate action creation and voiding, sign-offs
  and break assignments each append a row with who did it and when. Read it with
  `GET /api/activity` (optionally `?asset=`, `limit`, `before`); each asset's rows are in its
  audit pack as `activity`. Deleting an asset keeps its rows. Schema: `ORG_MIGRATIONS` entry 16
  adds the `activity` table.
- Archive an asset instead of deleting it (#578): `POST /api/assets/:id/archive` and
  `/unarchive` (owners only). An archived asset is skipped by `syncAll`, does not count towards
  the watch limit, and keeps its history, books, runs and exports readable while refusing every
  change. Unarchiving resumes indexing; after a pause longer than the network keeps events it
  reports the usual gap message. Schema: `ORG_MIGRATIONS` entry 15 adds `assets.archived_at`.
- Import preview (dry run) for registers, journals and instructions
  (`POST /api/assets/:id/registers/preview`, `/journal/preview`, `/instructions/preview`): the same
  parser and validation as the real import, with counts, the first parsed rows, the issues and, for
  a register, the summary against chain state at its as-of time; nothing is written (#568).
- A dividend paid in an asset nobody watches now watches that asset automatically as a hidden,
  flow-only asset, so the payments can be reconciled (#569). Schema: `ORG_MIGRATIONS` entry 11
  adds `assets.flow_only`.
- A four-eyes rule for sign-off (#539): with `requireSecondSigner` on (`PATCH /api/org/settings`,
  owners only; off by default), a break cannot be resolved by the person who acknowledged it or
  who imported the register. Schema: `ORG_MIGRATIONS` entry 10 adds `registers.imported_by_id`.
- Assign a break to a workspace member (`PUT /api/assets/:id/notes/assignee`) and list current
  breaks by owner (`GET /api/assets/:id/breaks?assignee=<id|none>`); the owner is in break payloads
  and the breaks CSV (#563). Schema: `ORG_MIGRATIONS` entry 9 adds `break_notes.assignee_id` and
  `assignee_label`.
- Workspace webhooks (#562): an owner sets an https endpoint (`PUT /api/org/webhook`) that gets an
  HMAC-signed POST (`x-concord-signature`) when a run or a corporate action has breaks, or a sync
  starts failing. Private, loopback and metadata addresses are refused, checked again at connect
  time; redirects are not followed and failed deliveries are retried, then logged.
- `concord reconcile-all` reconciles every asset that has a register in one command, continuing
  past an asset that fails and summarising each result; `--fail-on-breaks` exits 2 when any
  asset has open breaks (#560).
- Scheduled corporate action terms (rate, ratio, window, exclusions, payer) can be edited before
  snapshot with `updateAction` (or `PATCH /api/actions/:id`). Schema: `ORG_MIGRATIONS` v12 adds
  the `action_history` table and `action_changes` view (#545).
- A printable HTML report of a reconciliation run, with its summary, coverage, register and run
  digests, and break sign-off history (`GET /api/reconciliations/:id/report`) (#552).
- `Concord.diffRegisters(asset, fromId, toId)` compares two registers of one asset by
  `holder_id`: holders added and removed, and holders whose units, accounts or statuses changed,
  each list sorted by holder id (#566).
- `Concord.diffRuns(fromId, toId)` compares two reconciliation runs of one asset: each break key
  is new, resolved, persisting, or changed when its fingerprint differs, every list sorted by
  key (#567).
- Dividend withholding (#570): `withholdingRate` and per-address `withholdingOverrides` on a
  dividend. The expected payment is the net of withholding, applied after the gross is rounded,
  and the action's result lines show `gross`, `withheld` and `net` (also in the audit pack).
- A per-asset reconciliation `tolerance` (smallest units): a holder whose chain and register
  balances differ by no more than it is treated as matched. Schema: `ORG_MIGRATIONS` v5 adds
  `assets.tolerance` (#564).
- Void a corporate action entered in error (`POST /api/actions/:id/void`, reason required) (#544).
  It keeps its place in the audit trail with no open breaks. Schema: `ORG_MIGRATIONS` entry 8 adds
  `actions.voided_at`, `voided_by` and `void_reason`.
- The runs list reads summary columns instead of parsing every stored result body (#531).
  Schema: `ORG_MIGRATIONS` entry 7 adds `runs.summary`, `status`, `chain_behind` and `open_breaks`,
  backfilled from existing results.
- Holdings checkpoints (#576): historical holdings (`asOf`), corporate-action snapshots and the
  current holdings replay from the nearest stored checkpoint, so their cost near the tip no longer
  grows with the length of the history. Results are unchanged. Schema: `ORG_MIGRATIONS` entry 6
  adds the `holdings_checkpoints` table and the `events_asset_ledger` index on `events`.
- Per-asset register freshness limits (#561): setting `registerMaxAgeDays` makes `assetSummary` report `registerStale: { ageDays }` once the latest register is older than that many days. Off unless set. Schema: `ORG_MIGRATIONS` entry 13 adds `assets.register_max_age_days`.
- Stored headline figures per asset (#575): the overview and `GET /api/assets/:id` read each
  asset's supply, holder and event counts and open-break counts from one row, rewritten after
  every change that moves them, so a poll no longer replays events or rebuilds the controls
  log. Schema: `ORG_MIGRATIONS` entry 14 adds the `asset_stats` table.
- CSV templates can include one illustrative example row with `?example=1` or `?example=true` (#200).
- The accounting core (`feat(core)`, `c402eae`): holdings replay from CAP-67 events, position
  and movement reconciliation with typed breaks, corporate-action entitlements (dividend,
  split, redemption), controls matching, amount parsing with exact decimal-string arithmetic.
- The API service (`feat(api)`, `5e965a5`): the RPC indexer with Horizon opening balances,
  accounts and per-workspace SQLite databases, sessions and invitations, rate limiting, the
  HTTP API and the `concord` CLI. First schemas: `CONTROL_MIGRATIONS` (users, orgs,
  memberships, sessions, invites) and `ORG_MIGRATIONS` (assets, events, registers, journals,
  instructions, runs, actions, notes).
- The dashboard (`feat(web)`, `ab20a37`): sign-in, breaks and sign-off, holdings, corporate
  actions, controls log, audit export, team management.
- Deployment (`build`, `ffce294`): Dockerfile and Render blueprint — listed because it is how
  operators run Concord.
- Workspace scaffolding, the product brief and README (`1ec94a5`, `601d473`), and the
  documentation set: workspaces/deploy/limits, license, contributing guide, security policy,
  architecture and CI (`e4f5b92`, `325ae12`).
