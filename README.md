# Concord

Reconciliation between tokenized securities on Stellar and the official books kept by transfer
agents, custodians and fund administrators.

When a security lives both on-chain and in a register, someone has to prove the two agree, every
day. Dividends, splits, freezes and clawbacks have to land on both sides. Today that work is
manual. Concord does it from ledger events.

**Status:** working, and ready to put in front of people. The indexer, reconciler,
corporate-actions engine, controls log and audit export run end to end behind sign-in, with a
private workspace per organisation. It has been exercised against Stellar mainnet: watching
Franklin Templeton's BENJI, Concord's unit total matched Horizon's own figure to the last decimal,
and a register built from the chain's holdings reconciled clean across all 1,005 positions (see
reproduction steps in [`docs/evidence/benji-mainnet.md`](./docs/evidence/benji-mainnet.md)). No
customer has used it. The product brief and kill criteria are in [`BRIEF.md`](./BRIEF.md).
Questions, bug reports and what to expect back: [`SUPPORT.md`](./SUPPORT.md). Answers to common questions are in [`docs/FAQ.md`](./docs/FAQ.md).

**Try it:** [concord-bobz.onrender.com](https://concord-bobz.onrender.com) is a hosted demo on
Render's free plan. It has no disk, so accounts and uploads are erased whenever it restarts or
sleeps (after about fifteen idle minutes), and it can take a minute to wake. Do not put real data
in it. [`docs/deploy/render.md`](./docs/deploy/render.md) covers rebuilding the practice workspace.

What it does, what it flags, why now and who it is for: [`docs/overview.md`](./docs/overview.md).
What it deliberately does not do: [`docs/limits.md`](./docs/limits.md); opening balances and per-holder cutoffs: [`docs/baselines.md`](./docs/baselines.md); measured scale limits up to 1M events: [`docs/capacity.md`](./docs/capacity.md).

## Stellar checks the books

A fund's register says who owns what. An auditor reading it has had to trust the fund, or Concord.
Now neither has to be trusted. The fund clicks **Publish**, and a contract on Stellar reads every
listed holder's balance itself. If they all match, it records the audit pack's digest for anyone to
check. If one holder is off by a single share, it refuses, whoever signs.

| | |
|---|---|
| <img src="./docs/img/proof-refused.png" alt="Audit export tab: Stellar refused this register. Holder H1 has 5,001 units on the register and 5,000 on Stellar, a difference of one"><br>**Refused.** The register is one share off, so it cannot be published. | <img src="./docs/img/proof-checked.png" alt="Public proof page: This is the pack Stellar accepted, with holders, total units, register lines and whole pack all marked Same"><br>**Checked.** An auditor compares their copy with Stellar's record. No account needed. |

Everything below is on Stellar testnet, and the fund and its holders are invented.

| Proof | Where |
|---|---|
| Contract | [`CA2XB7A2ONQS2SKB7UZY53UNW33RGHAWRYXBAFBINHXQB4VFGZ3JMFNN`](https://stellar.expert/explorer/testnet/contract/CA2XB7A2ONQS2SKB7UZY53UNW33RGHAWRYXBAFBINHXQB4VFGZ3JMFNN) ([source](./contracts/register-proof/src/lib.rs)) |
| Audit pack published from the dashboard: accepted | [`fe860a6c…863321`](https://stellar.expert/explorer/testnet/tx/fe860a6cc74cac1356c4ae0fbd536a506d9d3968219b446a95d3867e49863321) |
| A register with one share added: refused on chain | [`1beed906…038aff`](https://stellar.expert/explorer/testnet/tx/1beed906af69853c17631a82bf7d6b9b9eb4109117d2be5c364ecc3b91038aff) |

**Check it yourself.** Ask the contract what it recorded, using only the
[Stellar CLI](https://developers.stellar.org/docs/tools/cli):

```sh
stellar contract invoke --network testnet --send=no \
  --id CA2XB7A2ONQS2SKB7UZY53UNW33RGHAWRYXBAFBINHXQB4VFGZ3JMFNN \
  --source-account GAZ3JTS3LQIMWGGQD6OB2XQI6F5A3WQEGTNGTE2XPYEODRCTK2OVYR5O \
  -- by_pack --asset CBCWUIDID5Z2CIDUMZJWV7LTIEEYY6XYY74LJOU4BVTOJ7VJRQ5TF6AS \
  --pack 427695e9fcdd3cc3bf1c3cbd85c4d6468b451265e3c3295d4cd423922b40af15
```

Or open [the live proof page](https://concord-bobz.onrender.com/#/proof/CBCWUIDID5Z2CIDUMZJWV7LTIEEYY6XYY74LJOU4BVTOJ7VJRQ5TF6AS/427695e9fcdd3cc3bf1c3cbd85c4d6468b451265e3c3295d4cd423922b40af15?tx=fe860a6cc74cac1356c4ae0fbd536a506d9d3968219b446a95d3867e49863321)
(it can take a minute to wake) and drop in
[the audit pack from that transaction](./docs/evidence/register-proof-pack.json). The same page is at
`/#/proof` when you [run Concord yourself](#run-it). Change any number in the file and try again. To run the contract's accept and refuse cases with fresh testnet accounts:
`pnpm demo:proof`.

The admin signs in their own wallet; Concord holds no keys and cannot move anything
([ADR-0006](./docs/adr/0006-relay-signed-proofs.md)). The contract cannot see a holder the register
leaves out (Concord checks that before publishing), and it speaks for one moment, not for later. It
has not been audited, and mainnet is not supported. More:
[contract](./contracts/register-proof/README.md), [auditor guide](./docs/auditor-guide.md).

### Built before and during Stellar Hacks: Full Orbit

Concord existed before the event. The submission period opened on 14 December 2026 at 16:00 UTC; the
last commit before it is [`f971617`](https://github.com/useconcord/concord/commit/f971617f9f82300b6659e44bd48d17b96f746bf9),
and [everything since](https://github.com/useconcord/concord/compare/f971617f9f82300b6659e44bd48d17b96f746bf9...main) can be compared.

| | |
|---|---|
| **Before** | The indexer, reconciler, corporate actions, controls log, audit pack, accounts, command line and dashboard. |
| **During: this entry** | The register proof contract ([#1543](https://github.com/useconcord/concord/pull/1543)); Publish to Stellar, wallet signing and the public proof page ([#1544](https://github.com/useconcord/concord/pull/1544)). |
| **During: open-source contributors** | Fixes, tests, documentation and dashboard work merged in the same weeks, such as the import preview ([#1396](https://github.com/useconcord/concord/pull/1396)) and the offline pack verifier ([#1506](https://github.com/useconcord/concord/pull/1506)). The commit history credits each author. |

## What it looks like

A practice fund on Stellar testnet, checked against invented books that disagree with it in
[known ways](./docs/demo-testnet.md). [How these are made](./docs/screenshots.md).

| | |
|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/img/overview-dark.png"><img src="./docs/img/overview-light.png" alt="Overview of watched assets on testnet: ACMEF Fund with 20,700 units, 6 holders and 12 open breaks, and USDX, its pay asset, with none"></picture><br>**Overview.** Every watched asset and its open breaks. | <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/img/reconciliation-dark.png"><img src="./docs/img/reconciliation-light.png" alt="Reconciliation tab: 10,100 units on chain against 10,200 on the register, 2 of 5 positions matched, and a table of seven open breaks"></picture><br>**Reconciliation.** The register against the chain. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/img/sign-off-dark.png"><img src="./docs/img/sign-off-light.png" alt="Sign-off panel open under an unrecorded movement of 400 units, with a note, Acknowledge and Resolve buttons, and the account's recent on-chain events"></picture><br>**Sign-off.** A note beside the on-chain evidence. | <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/img/corporate-action-dark.png"><img src="./docs/img/corporate-action-light.png" alt="Dividend of 0.05 per unit: 512.5 USDX expected, 495 observed, with one holder paid short and one not paid"></picture><br>**Corporate action.** What each holder was owed and paid. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/img/controls-dark.png"><img src="./docs/img/controls-light.png" alt="Controls tab: eight control actions on chain, seven backed by an instruction, a clawback with none, and a freeze instruction never executed"></picture><br>**Controls log.** Freezes and clawbacks against instructions. | <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/img/export-dark.png"><img src="./docs/img/export-light.png" alt="Audit export tab: period fields, a button to download the audit pack, and nine CSV downloads from holdings to instructions"></picture><br>**Audit export.** The evidence for a period. |

## Run it

Needs Node 24+ and pnpm 10.22 (pinned in `package.json`). Nothing else: storage is SQLite through `node:sqlite`.

```sh
pnpm install
pnpm build
pnpm start            # API and dashboard on http://127.0.0.1:4400
```

Open the address, create a workspace, and watch an asset. Mainnet and testnet are both served;
the switch is at the top left. A new workspace is empty. Concord ships no sample data: the chain
side comes from the ledger, and the register side is the file you upload. The
[dashboard user guide](./docs/user-guide.md) walks through each tab.

`pnpm test` runs the unit and service tests. `pnpm dev` runs the API and the dashboard with reload.

Configuration is by environment variable, or a `.env` file beside `package.json`; see
[`.env.example`](./.env.example) and [`docs/CONFIGURATION.md`](./docs/CONFIGURATION.md) for every
variable. Mainnet defaults to free public RPC endpoints for light use. For higher volumes,
[configure a paid Stellar RPC provider](./docs/rpc-providers.md). Where the databases live and what is
safe to delete: [`docs/data-directory.md`](./docs/data-directory.md). What personal data is
stored and how to remove it: [`docs/privacy.md`](./docs/privacy.md).

## Accounts and workspaces

A **workspace** holds the assets an organisation watches and the books it uploads, in a SQLite
file of its own ([why](./docs/adr/0001-sqlite-per-tenant.md), [isolation](./docs/tenancy.md)). People
sign in with email and password, or with Google ([setup](./docs/google-signin.md)); Concord sends no
email, so invitations travel by link. **Owners** manage people, workspace settings, and asset
archiving/removal; **Members** handle day-to-day operations including watching/editing assets,
importing/deleting registers, and break notes ([roles](./docs/roles.md),
[permission matrix](./docs/PERMISSIONS.md)). `CONCORD_SIGNUP=open` lets anyone create a workspace, `CONCORD_SIGNUP=code`
needs a code from `pnpm concord signup-code`; see the [operator guide](./docs/operator-guide.md).
The [operator runbook](./docs/OPERATING.md) has the commands to copy for sign-up codes, reset links,
lockouts, lost invitations, deleting a workspace and backups.

## Command line

Everything on the dashboard except team management is also on the command line. It
works on the same data directory as the server, and may run while the server does.

```sh
pnpm concord orgs
export CONCORD_ORG="Harbourline Transfer"     # or pass --org to each command
pnpm concord watch FUND:GISSUER... --name "Example Fund" --ignore GTREASURY...
pnpm concord register FUND ./register.csv --as-of 2026-10-06T21:00:00Z
pnpm concord action FUND split --record 2026-10-01T21:00:00Z --ratio 2:1
pnpm concord reconcile-all --fail-on-breaks
pnpm concord export FUND --out audit.json
pnpm concord --help
```

Every command, option and exit code (journal, instructions, dividends, controls, backup and the
rest) is in the [command-line reference](./docs/cli.md). The audit pack format is in
[`docs/audit-pack.md`](./docs/audit-pack.md).

## Input files

All CSV with a header row. Amounts are decimals in whole units; more precision than the asset
carries is rejected, not rounded (see [`docs/adr/0002-bigint-amounts.md`](./docs/adr/0002-bigint-amounts.md)).
Rows that cannot be read are listed with their line number and
the reason, and the rest of the file is loaded. Each import form offers a blank template.

| File | Columns |
|---|---|
| Register | `holder_id`, `units`, and optionally `holder_name`, `account`, `status` (`active` or `frozen`). Several holders may share one `account` (omnibus). |
| Journal | `ref`, `date`, `type` (`issue`, `transfer`, `redeem`, `clawback`), `units`, and optionally `from_account`, `to_account`, `tx_hash` |
| Instructions | `ref`, `type` (`authorize`, `freeze`, `unfreeze`, `clawback`), `account`, `issued_at`, and optionally `units` (required for a clawback), `approved_by`, `reason` |

## Deploying

The [`Dockerfile`](./Dockerfile) builds one image that serves the API and the dashboard. Give it
a volume at `/data`, put TLS in front, and set `CONCORD_PUBLIC_URL` to the https address people
open.

```sh
docker build -t concord .
docker run -p 4400:4400 -v concord-data:/data -e CONCORD_PUBLIC_URL=https://concord.example.com concord
```

Concord is a single process with a background indexer and SQLite files, so it needs one
always-on instance with a local disk. It does not fit serverless hosts.
[`render.yaml`](./render.yaml) deploys it to Render's **free** plan for a preview only: that plan
has no persistent disk, so every account, upload and sign-off is erased when the service restarts or
spins down after fifteen idle minutes (set `CONCORD_EPHEMERAL=1` to make the dashboard say so), and
restarts also reset all in-memory rate-limit and lockout counters. For anything people should come
back to, use a single instance with a disk at `/data` and leave that variable unset; the
[paid Render disk and migration guide](./docs/deploy/render.md) covers that move. Running more than
one instance halves in-memory rate-limit protection and breaks OAuth callbacks because the OAuth
state signing secret is per process (tracked in [#695](https://github.com/useconcord/concord/issues/695)).

TLS: [nginx and Certbot](./docs/deploy/nginx.md), [Caddy](./docs/deploy/caddy.md). Hosts:
[Docker Compose](./docs/deploy/docker-compose.md) (copy `.env.example` to `.env` at the repository
root, then `docker compose -f deploy/docker-compose.yml up -d --build`), [Fly.io](./docs/deploy/fly.md) (with the [single-machine template](./deploy/fly.toml)),
[systemd](./docs/deploy/systemd.md). Running it: [monitoring](./docs/monitoring.md),
[backup and restore](./docs/backup-restore.md), [versioning](./docs/versioning.md), [upgrading and rolling back](./docs/upgrading.md).

## Layout and more documentation

Three packages: `packages/core` (the accounting, no I/O), `services/api` (RPC indexer, SQLite
stores, accounts and workspaces, HTTP API, CLI) and [`apps/web`](./apps/web/README.md) (the
dashboard); see [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md). The Soroban contract is in
[`contracts/register-proof`](./contracts/register-proof/README.md). Tables: [`docs/schema.md`](./docs/schema.md).
Stellar concepts for finance and compliance readers: [`docs/glossary-stellar.md`](./docs/glossary-stellar.md).
Architecture decisions: [`docs/adr/`](./docs/adr/README.md).

- [`docs/overview.md`](./docs/overview.md): what it does, what it flags, why now, who buys it.
- [`docs/openapi.yaml`](./docs/openapi.yaml): the HTTP API as OpenAPI 3.1, every route with its auth, the same-origin rule, the `x-concord-org` header, body limits and status codes. [`docs/api.html`](./docs/api.html) renders it; error bodies are in [`docs/API.md`](./docs/API.md).
- [`docs/limits.md`](./docs/limits.md): the deliberate limits (fractions of the smallest unit in splits drop unless cash in lieu is configured; rate-limit and lockout counters live in memory and reset on restart, and each process has its own OAuth state secret — see [#695](https://github.com/useconcord/concord/issues/695)); [`docs/ROADMAP.md`](./docs/ROADMAP.md)
  says which are next to fall.
- [`docs/baselines.md`](./docs/baselines.md): opening balances (baselines), Horizon paging, per-holder cutoffs, and blind spots.
- [`docs/importing-a-register.md`](./docs/importing-a-register.md): the register file, choosing the as-of time (end of day, time zones), the chain-behind warning, rejected rows, and a sample file.
- [`docs/controls.md`](./docs/controls.md): the controls log rules for compliance officers: how freezes, authorisations, unfreezes and clawbacks are classified, when an instruction covers an action (72-hour window), pending versus never executed, and what unknown history hides. The tab itself is in [`docs/controls-tab.md`](./docs/controls-tab.md).
- [`docs/troubleshooting-indexing.md`](./docs/troubleshooting-indexing.md): troubleshooting guide for indexing and chain errors.
- **Scale**: [`docs/capacity.md`](./docs/capacity.md) documents measured limits up to 1,000,000 events (~1.2s replay time, ~640 MB RSS, ~322 MB SQLite footprint per million events), with reproducible benchmark script.
- [`docs/prior-art.md`](./docs/prior-art.md): the prior-art check against the brief's first kill
  criterion (someone already ships this for Stellar): dated sources, kill criteria, re-check schedule.
- [`docs/demo-testnet.md`](./docs/demo-testnet.md): `pnpm demo:testnet` issues a practice asset on
  testnet and writes invented books for development, which disagree with the chain in known ways.

## Contributing

Contributions are welcome. Start with [`CONTRIBUTING.md`](./CONTRIBUTING.md) for setup, the rules
that matter and the full list of contributor guides, and
[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) for how the code fits together. Report security
problems privately, as described in [`SECURITY.md`](./SECURITY.md). Everyone taking part is expected
to follow the [Code of Conduct](./CODE_OF_CONDUCT.md).

## License

[MIT](./LICENSE). User-visible and schema changes are listed in [`CHANGELOG.md`](./CHANGELOG.md).
