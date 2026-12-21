# Controls log: the rules

For compliance officers who need to know exactly how Concord decides whether a freeze, an
authorisation, an unfreeze or a clawback was approved. Each rule names the code that applies it, so
it can be checked rather than taken on trust.

For a walk through the tab, the instruction file and a worked example, read
[The Controls tab](./controls-tab.md). What each break means and what to do about it is in the
[break glossary](./breaks.md#3-issuer-control-breaks).

## 1. What counts as a control action

Concord reads two kinds of on-chain event for an asset, `set_authorized` and `clawback`
([`concord.ts` `loadControlEvents`](../services/api/src/concord.ts#L1478-L1482)), in ledger order, and
classifies each one ([`controlEvents`](../packages/core/src/controls.ts#L126-L158)):

| On chain | Classified as |
| --- | --- |
| `clawback` | **Clawback**, with the units taken |
| `set_authorized`, not authorised | **Freeze** |
| `set_authorized`, authorised, on an account Concord has seen frozen | **Unfreeze** |
| `set_authorized`, authorised, on any other account | **Authorisation** |

"Seen frozen" means the last thing Concord saw for that account was a freeze, or the account was
recorded as not authorised in the asset's opening balances
([`concord.ts`](../services/api/src/concord.ts#L3780-L3783)). The chain itself does not distinguish an
unfreeze from an authorisation.

An event with no account is skipped ([`controls.ts`](../packages/core/src/controls.ts#L143)). Any
other event name, including a token's own freeze event, is not a control action at all, so a token
that does not emit these two events shows an empty log.

## 2. When an instruction covers an action

An instruction covers an on-chain action only when all of these hold
([`compatible`](../packages/core/src/controls.ts#L160-L168) and
[the match](../packages/core/src/controls.ts#L183-L196)):

1. **Same account.** The address must be identical. The importer only checks that an account is
   present ([`controls.ts`](../packages/core/src/controls.ts#L42)), so a mistyped address imports
   cleanly and then matches nothing.
2. **Same type.** A freeze needs a `freeze` instruction and a clawback a `clawback` instruction. An
   `authorize` and an `unfreeze` instruction each cover either kind of authorisation, because which
   one the chain event was depends on history Concord may not have seen.
3. **Same units, for a clawback.** The instruction's units must equal the units clawed back exactly.
   Units are read at the asset's own number of decimals
   ([`concord.ts`](../services/api/src/concord.ts#L2206)) and must be greater than zero
   ([`controls.ts`](../packages/core/src/controls.ts#L50-L55)).
4. **Issued before the action, inside the window.** `issued_at` must be no later than the time the
   action's ledger closed, and the action no more than the window after `issued_at`. Both ends are
   inclusive ([`controls.ts`](../packages/core/src/controls.ts#L187-L188)).
5. **Not already used.** One instruction covers one action. Two freezes of the same account need two
   instructions.

The window is **72 hours** by default
([`concord.ts`](../services/api/src/concord.ts#L323)). It is a setting of each asset,
`instructionWindowHours`, a whole number from 1 to 720
([`concord.ts`](../services/api/src/concord.ts#L325-L334)), set when the asset is added or changed
with `PATCH /api/assets/:id`. The dashboard does not show it.

### Which instruction is used

Actions are taken in ledger order. Each one takes the **earliest-issued** unused instruction that
covers it ([`controls.ts`](../packages/core/src/controls.ts#L177) and
[L185](../packages/core/src/controls.ts#L185)). Only after every action has had its chance at an
on-time match does Concord look for late ones (below), so an instruction that properly covers a later
action is never used up as "late" for an earlier one.

### An instruction written after the action

If no instruction covered an action, Concord looks for a matching instruction issued **after** it,
no more than the window after it, and not later than the time the chain has been read to
([`controls.ts`](../packages/core/src/controls.ts#L208-L214)). If it finds one, it reports a single
**Late instruction** and marks that instruction used. Otherwise the action is an **Uninstructed
control**. Both are high severity.

## 3. Pending, never executed, and the rest

Every instruction not used by an action ends up in exactly one of these
([`controls.ts`](../packages/core/src/controls.ts#L243-L273)). "Now" is the time the chain has been
read through, not the clock ([`concord.ts`](../services/api/src/concord.ts#L3792)).

| State | Rule | Reported as |
| --- | --- | --- |
| Dated in the future | `issued_at` is after now | **Instruction in the future**, medium |
| Pending | its window has not ended: `issued_at` + window is now or later | Listed as awaiting execution. **Not** a break |
| Unverifiable | its whole window ended before the history Concord has | Returned as `unverifiable`. **Not** a break |
| Never executed | its window ended, inside the history Concord has, with no action matched | **Unexecuted instruction**, medium |

Pending is not a lesser form of never executed. A pending instruction can still be carried out on
time. It becomes never executed only once its window has fully passed with nothing matching it.

## 4. When history before the index is unknown

Concord can only judge actions it has seen, and how far back that goes depends on how the asset was
added ([`concord.ts`](../services/api/src/concord.ts#L3784-L3786)):

- **From a start ledger you named:** the history is trusted to begin where you meant. Nothing is
  marked unverifiable.
- **From a baseline,** or from the RPC provider's rolling window: the history begins there. An
  instruction whose whole window ended before that point is **unverifiable**, because the action may
  have happened unseen ([`controls.ts`](../packages/core/src/controls.ts#L261-L264)). An instruction
  whose window reaches past that point is still checked.
- **Accounts frozen before the history begins** are known to be frozen only if the opening balances
  recorded them as not authorised. Otherwise their next authorisation reads as an authorisation, not
  an unfreeze, which is why rule 2 treats the two as one.

## 5. What matching does not check

- Who signed the transaction on chain, or whether `approved_by` was entitled to approve. Matching is
  by account, type, units and time only.
- Whether the approval was right. A matched instruction shows that a record existed in time, not that
  the action was justified.

These rules are tested in
[`packages/core/test/controls-sample.test.ts`](../packages/core/test/controls-sample.test.ts), which
runs the worked example from the [Controls tab guide](./controls-tab.md#4-a-worked-example).
