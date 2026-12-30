# ADR-0006: Relay one kind of transaction, signed outside Concord

- **Status:** Proposed
- **Date:** 2026-12-30
- **Deciders:** maintainers
- **Related:** [ADR-0004](./0004-read-only.md), [`contracts/register-proof`](../../contracts/register-proof/README.md)

## Context

ADR-0004 says Concord holds no keys, builds no transaction and has no code path that submits one. The
register proof contract lets a fund publish an audit pack's digest, and refuses if any listed holder's
balance differs from the register. Someone has to build that transaction from the reconciled register
and hand it to the network. Asking the fund's admin to assemble a 190-line contract call by hand would
mean nobody publishes.

## Decision

Concord may build and relay a call to `publish` on the register proof contract, and nothing else.

- **No keys.** The asset's admin signs in their own browser wallet. The server returns an unsigned
  transaction and accepts it back signed. It has no key to use, store or leak.
- **One call.** `submitProof` refuses anything but a single `publish` call to the configured contract,
  for that asset and for an audit pack this workspace archived (`services/api/src/proof.ts`, `read`;
  `services/api/src/concord.ts`, `submitProof`).
- **Nothing moves.** The contract reads balances and stores a record. It cannot transfer, freeze,
  issue or claw back. The signer pays the network fee.
- **A person confirms each one.** The dashboard shows what will be published and the wallet shows the
  transaction. No background work prepares or sends a proof.
- **Testnet only.** Mainnet assets have no proof contract configured, so they are refused.

If accepted, this replaces ADR-0004's statements that Concord builds no transaction and has no route
that takes one. The rest of ADR-0004 stands: no keys, no execution of corporate actions, and its rules
for proposals that would add signing.

## Considered options

- **Leave publishing to a separate command-line tool.** It keeps the server free of any submit path,
  but the admin would have to run it with a key on disk, which is worse for them than a wallet.
- **Let the wallet submit directly.** The server would still build the transaction, and the dashboard
  would need to reach Stellar from the browser, which the content security policy forbids today.
- **Have Concord sign with its own key.** Rejected. That is custody of a kind, and the proof would say
  Concord vouches for the register, when the point is that the fund does and the contract checks it.

## Consequences

- "Concord cannot move anything" stays true. "Concord never submits anything" does not, and the docs
  that said so are corrected in the same change.
- A compromised server could prepare a proof for the wrong pack and hope the admin signs it. The
  contract would still refuse a register that does not match, and the wallet shows the call.
- The check stays independent: the contract compares the register with balances it reads itself, not
  with Concord's figures.
- Mainnet needs a contract review and a decision of its own.
