# Register proof

A fund's official register says who owns what. The same shares also exist on Stellar. This contract
takes the register's lines, reads each of those balances itself, and records the audit pack they came
from only if every line matches. If one line is wrong, Stellar refuses the transaction.

Built during Stellar Hacks: Full Orbit (from 30 December 2026). The rest of Concord existed before
the event.

## On testnet

| What | Where |
|---|---|
| Contract | [`CA2XB7A2ONQS2SKB7UZY53UNW33RGHAWRYXBAFBINHXQB4VFGZ3JMFNN`](https://stellar.expert/explorer/testnet/contract/CA2XB7A2ONQS2SKB7UZY53UNW33RGHAWRYXBAFBINHXQB4VFGZ3JMFNN) |
| A register that matches: accepted | [`f9eccbde…a5c13d`](https://stellar.expert/explorer/testnet/tx/f9eccbde370e539b758c6c094bda284ad2798151c9c63a2bcc14277fc0a5c13d) |
| The same register with one share added: refused | [`1beed906…038aff`](https://stellar.expert/explorer/testnet/tx/1beed906af69853c17631a82bf7d6b9b9eb4109117d2be5c364ecc3b91038aff) |
| A real Concord audit pack: accepted | [`a24850a3…7bbf`](https://stellar.expert/explorer/testnet/tx/a24850a38dd984afce6b11bef7656645ba485b1ea7a51f6911c42b912a227bbf) |
| Wasm SHA-256 | `bbd6261c42964a423d9b1516bcce749c9543768ccc3e6e40364fe9c43c0b0df4` |

The fund and its holders are invented. In the first two transactions the pack digest is a stand-in;
the third carries the digest of an audit pack Concord made.

## Functions

| Function | Who | What it does |
|---|---|---|
| `check(asset, lines)` | anyone, read-only | Returns the lines that differ from the live balance |
| `publish(asset, pack, lines)` | the asset's admin | Records the pack if every line matches; otherwise fails with `RegisterMismatch` |
| `by_pack(asset, pack)` | anyone, read-only | Latest proof for an audit pack's SHA-256 digest |
| `get(asset, seq)`, `count(asset)` | anyone, read-only | Proofs by number |

`lines` maps each account to its units in the asset's smallest unit. The contract has no owner and no
upgrade path, and it never holds funds.

## What it does not prove

- It compares balances at the moment of publishing, not at an earlier date.
- It cannot see a holder the register leaves out. Concord's own reconciliation finds those.
- It cannot tell that the lines came from the pack named beside them. It records `lines_hash`, the
  SHA-256 of the lines it checked, so anyone holding the pack can compare.
- The submitted accounts and units become public. Never submit names.
- One transaction can read at most 200 holder balances on today's testnet settings.
- It has not been audited.

## Run it

Needs Rust with the `wasm32v1-none` target, `stellar-cli` 25.2 or later, and `pnpm install` at the
repository root. No secrets: the demo makes fresh testnet accounts.

```bash
cd contracts/register-proof
cargo test
stellar contract build
cd ../..
pnpm demo:proof "$PWD/contracts/register-proof/target/wasm32v1-none/release/register_proof.wasm"
```

Leave out the path to use the contract above instead of deploying another.
