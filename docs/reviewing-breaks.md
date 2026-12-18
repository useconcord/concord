# Reviewing and signing off breaks

A **break** is a place where what Concord reads from the Stellar ledger disagrees with something you
told it: the register, the transaction journal, an issuer instruction, or a corporate action's
terms. This guide is for the person who works the list: what each break means, what usually caused
it, what to do about it, and what to choose when you sign it off.

Other documents go deeper on the parts they cover:

- [Break-type glossary](./breaks.md): keys, severities and investigation steps for each type.
- [Sign-off semantics](./signoff.md): how a note is stored and tied to the figures.
- [Roles](./roles.md): who may sign off.

---

## 1. Choosing a status

Every break is in one of three states. You set it with the three buttons under a break's row in the
dashboard: **Acknowledge**, **Resolve** and **Reopen**.

| Status | Button | Choose it when | Note required | What happens next |
| --- | --- | --- | --- | --- |
| `open` | Reopen (shown only on a break that is not open) | Nobody has dealt with the break, or an earlier sign-off was wrong and the break should go back in the working queue. | No | The break stays in the queue. Your note and your name are still recorded. |
| `acknowledged` | Acknowledge | The difference is real, you know why, and it is expected to clear on its own, for example a transfer still in flight or a settlement that has not booked yet. | Yes | The break stays listed, marked acknowledged. It reopens if the figures change. |
| `resolved` | Resolve | The cause has been corrected or the adjustment is complete, on the books or on chain. | Yes | The break stays listed, marked resolved. It reopens if the figures change. |

Rules of thumb:

- **Acknowledge means "understood, waiting". Resolve means "fixed".** If you cannot yet say the
  books and the chain agree, acknowledge.
- A resolved break is not deleted. The next reconciliation lists it again with the same status for
  as long as the difference exists. If it has really been corrected, the difference disappears and
  the break is no longer produced.
- Signing off does not change anything on the ledger or in the register. It only records a decision.

### Reopening happens by itself

A sign-off holds only while the figures it was written against are unchanged. Concord stores the
figures with your note (the break's *fingerprint*). If the next reconciliation shows different
figures, for example a 10-unit difference that is now 25 units or 5, then:

- the break goes back to **open** without anyone touching it;
- the dashboard says *"The figures changed after the last sign-off, so this break reopened. The
  earlier note is kept below."*;
- your earlier note and name are kept, so you can see what was decided and on which figures.

To sign it off again, read the new figures and write a new note. See
[Sign-off semantics](./signoff.md#5-when-a-break-reopens-and-the-note-goes-stale) for the exact rule.

### Writing a note an auditor can use

The note is the part an auditor reads beside your decision. Say what the cause is, what you checked,
and what is expected to happen (or has happened) next, with a reference to the ticket or document if
there is one. A note can be up to 4,000 characters. There is one current note per break: signing off
again replaces it on the break, but every earlier decision stays in the break's history.

### Who is recorded

You never type your name. The server takes it from your signed-in session and records
`Your Name <you@example.com>`, and the dashboard shows this under the note box before you save. When
a sign-off comes from the command line it is recorded as `cli:<your-unix-user>`. Nobody can sign as
someone else by adding a field to a request.

### Where your notes appear in the audit export

Each sign-off ends up in the audit pack, so an auditor can see what was decided without opening the
dashboard:

- **Breaks CSV:** one row per break with `status`, `note`, `noteAuthor` and `history`. The `history`
  column holds every sign-off for that break, oldest first, as JSON: the status, note, author and time of
  each.
- **Reconciliation report (HTML):** each break has a *Current note*, *Noted by*, *Noted at* and
  *Stale note* line, and a *Sign-off history* table.
- **Audit pack (JSON):** the full sign-off history for the asset is under `signoffHistory`.

---

## 2. Break types

Every break the dashboard can show is listed below, under the label the dashboard uses, with the
code the CSV and the API use in brackets. For each there is what it means, the usual causes, and
what to do first.

Severity is shown in the break's data as `high` or `medium`; `high` is the one to look at first.

### Position breaks: your register against the chain

Raised when you upload a register and Concord compares each holder's units with the ledger.

#### Quantity mismatch (`QUANTITY_MISMATCH`), high

The holder is on both sides, but the units differ.

- **Usual causes:** a trade settled on one side and not yet on the other; an off-chain transfer
  booked by the transfer agent with no matching Stellar payment; rounding in the register export.
- **What to do:** look at the account's recent activity on the Events tab, then at the register's
  position as of its date. If one side is simply behind, acknowledge until it catches up, then resolve
  when the figures match.

#### Not on register (`MISSING_IN_REGISTER`), high

An address holds a balance on chain but is not on the register.

- **Usual causes:** a transfer between wallets to a holder who has not been onboarded yet; the
  holder dropped from the register export.
- **What to do:** find the transaction that funded the address, then ask the transfer agent whether
  the holder is pending or recorded under another address. Acknowledge while onboarding completes.

#### Not on chain (`MISSING_ON_CHAIN`), high

The register has units for an address that holds none on chain.

- **Usual causes:** an issuance booked but not yet sent; a trustline that was closed; a typo in the
  Stellar address in the register file.
- **What to do:** check whether a mint is pending, and check the address in the register against the
  holder's wallet. Resolve once the register is corrected or the units are issued.

#### Unmapped holder (`UNMAPPED_HOLDER`), medium

A register holder has units but no Stellar address on file, so there is nothing to compare with.

- **Usual causes:** a holder who has not given a wallet, or who is meant to hold off chain.
- **What to do:** if the fund's terms allow holding without a wallet, acknowledge with a note saying
  so. Otherwise get the address added to the register.

#### Status mismatch (`STATUS_MISMATCH`), medium

The register says the holder is active or frozen, and the chain says the opposite.

- **Usual causes:** a compliance hold placed in the register but not yet applied on chain; an
  on-chain freeze (a court order or a sanctions match) that the register has not caught up with.
- **What to do:** compare the two statuses on the break, then look at the Controls tab for the
  freeze or unfreeze and its instruction. Acknowledge while compliance and operations line the two up.

#### Supply mismatch (`SUPPLY_MISMATCH`), high

Total units outstanding on chain differ from the register's total. There is one per asset.

- **Usual causes:** the individual position breaks above, added up; a treasury or issuer account
  counted on one side and not the other; a register file missing rows.
- **What to do:** deal with the position breaks first, since fixing them usually clears this one.
  If an issuer treasury or distribution account should be left out of the comparison, it belongs in
  the asset's *Addresses kept off the register* (set when the asset is added).
  When the message says the difference is *likely a consequence of the incomplete history flagged
  below*, fix that first.

#### Incomplete history (`INCOMPLETE_HISTORY`), high

Concord has not seen this holder's whole history, so it cannot trust the balance it computed.
Quantity differences for that holder are folded into this break instead of being raised separately.

- **Usual cause:** the asset is watched from a point after the holder first received units.
- **What to do:** take a baseline (see [Baselines](./baselines.md)) so the opening balances come
  from a known ledger. Acknowledge while that is arranged.

### Movement breaks: your journal against the chain

Raised when you import a transaction journal and Concord matches each entry to a transfer, mint, burn
or clawback on the ledger.

#### Movement amount mismatch (`MOVEMENT_AMOUNT_MISMATCH`), high

An entry that cites a transaction hash was matched to that transaction, but they disagree on the
units. (An entry with no hash is matched only on exact units, so a units difference there shows up as
an unsettled entry plus an unrecorded movement instead.)

- **Usual causes:** fees or a partial fill netted on one side; a typing error in the journal.
- **What to do:** compare the entry's units with the transaction's amount. Correct the journal, or
  acknowledge while an adjusting entry is made.

#### Unsettled entry (`UNSETTLED_ENTRY`), high

A journal entry has no matching event on chain. If the entry cites a transaction hash, the break says
that transaction has no matching ledger event.

- **Usual causes:** the transaction was rejected or never sent; the hash is for another asset or
  network; the date is outside the matching window.
- **What to do:** if there is a hash, look the transaction up. Acknowledge if it is still to be sent;
  resolve once it settles or the entry is voided.

#### Unrecorded movement (`UNRECORDED_MOVEMENT`), high

Something moved on chain and no journal entry accounts for it.

- **Usual causes:** a peer-to-peer transfer the transfer agent was not told about; an issuer mint,
  burn or clawback left out of the journal export.
- **What to do:** open the event to see its kind and the accounts involved, and check the transfer
  agent's pending batches. Acknowledge while the entry is booked afterwards.

### Distribution breaks: a corporate action against what was paid

Raised for one dividend, split or redemption, comparing what each record-date holder was owed with
what the chain shows they received in the execution window. See the
[corporate actions guide](./corporate-actions-guide.md).

#### Missing (`MISSING`), high

A holder who was owed something received nothing.

- **Usual causes:** the payment failed for that address (for example no trustline for the payment
  asset); the holder was left off the payout file.
- **What to do:** check the holder's trustline and the paying agent's logs. Acknowledge while a
  catch-up payment is made.

#### Short (`SHORT`), high

A holder received less than their entitlement.

- **Usual causes:** withholding tax or fees taken without being in the terms; rounding.
- **What to do:** compare the expected and observed figures, and check whether the gap is a tax rate or
  a rounding rule. Acknowledge if it is verified withholding or agreed rounding.

#### Excess (`EXCESS`), high

A holder received more than their entitlement.

- **Usual causes:** a payment sent twice; the entitlement worked out wrongly off chain.
- **What to do:** open the transaction hashes on the payment to look for a duplicate, then arrange the
  return or an offset. Acknowledge while that is in hand.

#### Unexpected (`UNEXPECTED`), medium (high if the payment is in the opposite direction to the entitlement)

An address with no entitlement at the record date received a payment.

- **Usual causes:** the holder bought after the record date; an excluded or treasury address included
  in the batch by mistake.
- **What to do:** check the address's balance at the record time and ask the paying agent why it was
  included. Acknowledge while funds are returned or the reason is documented.

### Control breaks: issuer actions against instructions

Raised on the Controls tab. Every freeze, unfreeze, authorisation and clawback on chain should be
backed by an approved instruction issued before it and within its execution window (72 hours by
default). See [Break-type glossary](./breaks.md#3-issuer-control-breaks) for the details.

#### Uninstructed control (`UNINSTRUCTED_CONTROL`), high

An on-chain action has no instruction behind it.

- **Usual causes:** an emergency action taken before a ticket existed; an instruction that exists but
  for another account, another action type or (for a clawback) another amount.
- **What to do:** find out who signed the transaction and why, and check the instruction log for a
  near match. This is the break to treat most carefully: acknowledge only once management has seen
  the action, and say so in the note.

#### Late instruction (`LATE_INSTRUCTION`), high

A matching instruction exists, but it is dated after the action it describes (within the execution
window). Concord reports this one break instead of an uninstructed action plus an unexecuted
instruction.

- **Usual causes:** the action was taken first and the approval written up afterwards; the
  instruction was logged with the wrong time.
- **What to do:** compare the instruction's `issued_at` with the transaction's close time, and
  establish who authorised it at the time. Acknowledge once that is documented.

#### Unexecuted instruction (`UNEXECUTED_INSTRUCTION`), medium

An approved instruction was never carried out on chain.

- **Usual causes:** operations did not send the transaction; the instruction was cancelled or replaced
  elsewhere and not updated here.
- **What to do:** find out whether the action is still wanted. If it was cancelled or reissued under a
  new reference, correct the instruction list and acknowledge.

#### Instruction dated in the future (`INSTRUCTION_IN_FUTURE`), medium

An instruction's date is later than the as-of time of the log, so it can be neither pending nor
overdue.

- **Usual causes:** a mistyped year or a time-zone error.
- **What to do:** correct the date in the instruction file and import it again. Acknowledge if it is
  intentionally dated ahead.

---

## 3. A short routine

1. Work the `high` breaks first, oldest first.
2. Open the break and read the figures. They are what your sign-off will be tied to.
3. Find the cause using the type's section above, and the events and transactions linked from the row.
4. Choose a status: **acknowledge** if it is understood and still to clear, **resolve** if it has been
   fixed.
5. Write the note, then save. If the figures move later, the break reopens and you do this again.
