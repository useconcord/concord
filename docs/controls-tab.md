# The Controls tab: instructions and the execution window

The issuer of a regulated asset can freeze a holder, lift a freeze, authorise a new holder, or claw
units back. Each of those leaves a mark on the ledger. The Controls tab checks that every one of them
was **approved off-chain first**, and that every approval was **actually carried out**.

You tell Concord what was approved by importing an *instruction file*. Concord reads what happened
on chain, lines the two up, and lists what does not match.

This guide explains the instruction file, how an instruction is matched to an action, the life of an
instruction from approval to execution, and what the tab can and cannot see. The break definitions
and what to check for each are in the [break glossary](./breaks.md#3-issuer-control-breaks), and how
a sign-off works is in [Sign-off semantics](./signoff.md).

---

## 1. The instruction file

A CSV with one row per approval. A header row is required; header names are not case sensitive and
spaces count as underscores. A blank starter file is available from **Blank template** on the tab, and a
worked file is at [`docs/samples/instructions-sample.csv`](./samples/instructions-sample.csv).

| Column | Required | What goes in it |
| --- | --- | --- |
| `ref` | Yes | Your own reference for the approval, such as a ticket number. Keep it unique, and keep it the same when you re-import. If a `ref` appears twice, the later row replaces the earlier one. |
| `type` | Yes | `authorize`, `freeze`, `unfreeze` or `clawback`. Upper case is fine, and `authorise` is accepted. |
| `account` | Yes | The Stellar address the action is taken on, exactly as it appears on chain. |
| `units` | Clawback only | How many units are to be clawed back, as a decimal amount (`250`, `1,250.5`). It must be greater than zero and may not have more decimal places than the asset. Ignored for the other types. |
| `issued_at` | Yes | When the approval was given, as a date and time with a time zone, such as `2026-11-10T09:00:00Z`. |
| `approved_by` | No | Who approved it. Shown in the log and carried into the audit export. |
| `reason` | No | Why. Shown in the log and carried into the audit export. |

A row with a problem is skipped and listed under the form with its line number and the reason (an
unknown type, a missing account, an unreadable `issued_at`, a clawback with no units). Rows without a
problem are still imported.

Two things the importer does **not** check, so check them before you import:

- The `account` is only checked for being present. A mistyped address imports without complaint and
  then matches nothing, so the approval ends up as *never executed* once its window has passed.
- `ref` identifies an instruction. Importing a row with a `ref` that already exists replaces it.
  Importing from the dashboard never removes an existing instruction that is missing from the new
  file, so a corrected file can be imported over an old one safely. (The API also offers a `replace`
  mode that removes the ones not in the file, and refuses to run if any row has a problem.)

---

## 2. How an instruction is matched to an action

Concord first works out what each on-chain control event was, then looks for an instruction for it.

### What the chain events become

Only two kinds of on-chain event feed the log: **`set_authorized`** and **`clawback`**. Concord turns
them into the four control types like this:

| On chain | Becomes |
| --- | --- |
| `clawback` | **Clawback**, with the number of units taken |
| `set_authorized` to *not authorised* | **Freeze** |
| `set_authorized` to *authorised* on an account that is currently frozen | **Unfreeze** |
| `set_authorized` to *authorised* on any other account | **Authorise** |

The chain does not say "unfreeze" or "authorise"; it only says the account is now authorised.
Concord decides which it is by what it has seen of that account before: if the last thing it saw
was a freeze, the new authorisation is an unfreeze, and otherwise it is an authorisation. An account
that was already frozen when Concord started watching counts as frozen when the asset was started
from a baseline that recorded it as unauthorised.

Because that decision rests on history, the two are treated as **interchangeable when matching**: an
instruction of type `authorize` covers an unfreeze and an instruction of type `unfreeze` covers an
authorisation. A freeze needs a `freeze` instruction, and a clawback needs a `clawback` instruction.

### The rules

For an on-chain action, an instruction covers it when **all** of these hold:

1. **Same account.**
2. **Compatible type**, as above.
3. **Same units, for a clawback.** The instruction's `units` must equal the amount clawed back
   exactly. A clawback of 251 does not match an instruction for 250.
4. **Issued before the action, and no more than the window before it.** `issued_at` must not be
   later than the moment the action closed on the ledger, and the action must be within the window
   after it. The window is **72 hours** unless it was changed for the asset.
5. **Not already used.** An instruction covers one action. Actions are taken in ledger order, and each
   takes the earliest-issued instruction that fits.

```text
                  issued_at                                    issued_at + 72 h
                      │                                               │
 ─────────────────────┼───────────────────────────────────────────────┼──────────────▶ time
                      │◀────────────── execution window ─────────────▶│
                      │                                               │
   action here        │   action here: COVERED                        │   action here
   (before approval)  │   (matched to this instruction)               │   (too late)
   is NOT covered     │                                               │   is NOT covered
```

Both ends are inclusive: an action at exactly `issued_at`, or exactly 72 hours after it, is covered.

### The window can be changed

72 hours is the default. It is a setting of the asset, `instructionWindowHours`, a whole number from
1 to 720. It can be set when the asset is added and changed later with `PATCH /api/assets/:id`; the
dashboard does not show it. The hint under the file field always says 72 hours, whatever the asset's
setting is.

---

## 3. The life of an instruction

Every instruction you have imported is in exactly one of these states, worked out afresh each time
the log is read.

```text
              issued_at is after "now"? ───────────────▶ DATED IN THE FUTURE   (a break)

   imported ─▶ matched to an on-chain action? ─────────▶ EXECUTED             (shown beside that action)
                       │ no
                       ▼
             still inside its window? ─────────────────▶ AWAITING EXECUTION   (the "Awaiting execution" table)
                       │ no
                       ▼
             window ended before the history we have? ─▶ UNVERIFIABLE          (cannot be checked)
                       │ no
                       ▼
                                                         NEVER EXECUTED        (a break)
```

"Now" here means the time the chain has been read up to, shown at the top of the log as *Chain read
through*. It is not the time on your clock.

| State | What it means | What to do |
| --- | --- | --- |
| **Executed** | An on-chain action was matched to it. The log shows its `ref`, approver and reason on that row. | Nothing. |
| **Awaiting execution** | Approved, nothing on chain yet, and its window has not ended. This is normal for an instruction that was approved a few hours ago. Counted under *Awaiting execution*. | Wait. If the window is about to end, chase whoever holds the keys. |
| **Never executed** | Its window ended and nothing on chain matched. Shown as an *Unexecuted instruction* exception, and counted under *Instructions never executed*. | Find out whether it was meant to happen. See [`UNEXECUTED_INSTRUCTION`](./breaks.md#unexecuted_instruction). |
| **Dated in the future** | `issued_at` is later than the time the chain has been read to, which is nearly always a typo in the year. It is neither awaiting nor overdue. | Correct the file and import it again. |
| **Unverifiable** | Its whole window ended before the history Concord has begins, so the chain cannot confirm or refute it. It is **not** a break. It is in the API response (`unverifiable`) but is not listed on the tab. | See section 5. |

An action can also be backed by an instruction that was written **after** it, within the window after
the action. Concord does not report that as two problems; it reports one **Late instruction**
exception and treats the instruction as used, so it is neither "never executed" nor "awaiting
execution". The action still shows *None* in the Instruction column and is counted under *No
instruction*, because no instruction stood behind it at the time.

---

## 4. A worked example

The file [`docs/samples/instructions-sample.csv`](./samples/instructions-sample.csv) has seven
approvals:

```csv
ref,type,account,units,issued_at,approved_by,reason
CTL-101,freeze,GEXAMPLE_ALICE,,2026-11-10T09:00:00Z,Priya Nair,Court order received 2026-11-10
CTL-102,clawback,GEXAMPLE_BOB,250,2026-11-12T10:00:00Z,Priya Nair,Erroneous allocation reversed
CTL-103,unfreeze,GEXAMPLE_ALICE,,2026-11-15T09:00:00Z,Priya Nair,Order lifted
CTL-104,authorize,GEXAMPLE_CAROL,,2026-11-05T09:00:00Z,Marcus Webb,New investor onboarded
CTL-105,freeze,GEXAMPLE_DAVE,,2026-11-19T18:00:00Z,Marcus Webb,Sanctions screening hit
CTL-106,freeze,GEXAMPLE_FRANK,,2026-11-17T10:00:00Z,Priya Nair,Approval written up after the freeze
CTL-107,authorize,GEXAMPLE_GRACE,,2027-11-18T09:00:00Z,Marcus Webb,Typo in the year
```

Suppose these six control actions happened on chain, and the chain has been read through
**2026-11-20 12:00 UTC**, with the default 72-hour window.

**The log** (the *Log* table on the tab):

| Closed (UTC) | Action | Account | Units | Instruction | Why |
| --- | --- | --- | --- | --- | --- |
| 2026-11-10 12:00 | Authorise | GEXAMPLE_CAROL | | *None* | CTL-104 was for this, but it was issued on 2026-11-05, more than 5 days earlier: outside the 72 hours. |
| 2026-11-10 14:00 | Freeze | GEXAMPLE_ALICE | | **CTL-101** | Issued 5 hours earlier, inside the window. |
| 2026-11-14 11:00 | Clawback | GEXAMPLE_ERIN | 100 | *None* | No instruction for this account at all. |
| 2026-11-14 22:00 | Clawback | GEXAMPLE_BOB | 250 | **CTL-102** | Same account, same 250 units, issued 60 hours earlier: inside the window. |
| 2026-11-15 16:00 | Unfreeze | GEXAMPLE_ALICE | | **CTL-103** | Alice was frozen, so this authorisation is an unfreeze; CTL-103 is an unfreeze issued 7 hours earlier. |
| 2026-11-16 10:00 | Freeze | GEXAMPLE_FRANK | | *None* | CTL-106 is dated the next day, so it was not there at the time. |

**Awaiting execution:** CTL-105 (freeze GEXAMPLE_DAVE), issued 2026-11-19 18:00. Its window runs to
2026-11-22 18:00, which is after the time the chain was read to, so it is still pending.

**Exceptions:**

| Exception | Severity | About | Why |
| --- | --- | --- | --- |
| Uninstructed control | high | The Carol authorisation | The only instruction for her, CTL-104, was too old to cover it. |
| Uninstructed control | high | The Erin clawback | Nothing covers it. |
| Late instruction | high | The Frank freeze and CTL-106 | CTL-106 matches the freeze but was issued 24 hours after it, inside the window after the action. One exception for the pair. |
| Unexecuted instruction | medium | CTL-104 (GEXAMPLE_CAROL) | Its window ended on 2026-11-08 and nothing matching happened inside it. The action that did happen came too late to count. |
| Instruction dated in the future | medium | CTL-107 | `2027` is after the time the chain was read to. |

**The figures at the top of the tab** are: 6 control actions on chain, 3 backed by an instruction,
**3** with no instruction (the Carol authorisation, the Erin clawback and the Frank freeze), **1**
instruction never executed, and **1** awaiting execution.

These results come from running the file through Concord's controls code. A test in
`packages/core/test/controls-sample.test.ts` runs the same file and events, so the example stays true
if the matching rules change.

---

## 5. What the tab cannot see

### Tokens that do not emit the standard events show an empty log

The log is built only from the standard `set_authorized` and `clawback` events that Stellar assets
emit ([CAP-67](./cap67-events.md)). A token that does not emit them, for example a token whose
contract reports a freeze under an event name of its own, produces **no control actions at all**.
Events Concord does not recognise are dropped without a warning.

The consequence is easy to miss. The log reads **"No control actions seen"**, the figures show zero
backed and zero uninstructed, and every instruction you import ends up as *awaiting execution* and
then *never executed*. An empty log for an asset you know has been frozen is a sign that the events are
not being recognised, not that nothing happened.

### History before Concord started watching

Concord can only judge actions it has seen. How much it has seen depends on how the asset was added:

- **Started from a ledger you named:** Concord trusts that it begins where you meant, and nothing is
  skipped.
- **Started from a baseline,** or from the rolling window of the RPC provider: the history begins at
  that point. An instruction whose whole execution window ended **before** it begins cannot be
  checked: the action may have happened and simply was not seen. Concord lists it as *unverifiable*
  instead of raising *Instruction never executed*. An instruction whose window reaches into the
  history we have is still checked.
- **Frozen at the start:** an account frozen before the history begins is known as frozen only if the
  baseline recorded it as unauthorised. Otherwise its later authorisation is read as an
  *authorisation*, not an *unfreeze*, which is why those two types are interchangeable when matching.

See [Baselines](./baselines.md) for how a baseline is taken.

### Other limits

- **Matching is by account, type, units and time only.** It does not check who signed the
  transaction, or that the `approved_by` person is allowed to approve.
- **An instruction covers one action.** Two freezes of the same account in one window need two
  instructions.
- **The log is as of a moment.** It shows the chain as read up to the time given as *Chain read
  through*, and the instructions imported so far.

---

## 6. A short routine

1. Keep the instruction file up to date and import it whenever an approval is given, **before** the
   action is taken if you can.
2. Check the import result: the number loaded, and any rows listed as problems.
3. Open the Controls tab. Look first at *No instruction* and *Instructions never executed*.
4. Work the exceptions with the [break glossary](./breaks.md#3-issuer-control-breaks), and sign them off
   as described in [Sign-off semantics](./signoff.md).
5. An instruction under *Awaiting execution* is not a problem until its window ends.
