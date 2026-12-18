# Importing a register

For people who run a register, or work from its exports, and want to load one into Concord and
understand what comes back. It covers the file, how the **Register as of** time works (including
the cut-off of an end-of-day register and time zones), the **chain behind** warning, and what
happens to rows Concord cannot read. The rest of the dashboard is in the
[user guide](./user-guide.md).

You need an asset that is already watched and has finished indexing: the header shows
**Indexed to ledger** and a time. While it still says **Not indexed yet**, the Reconciliation tab
asks you to wait.

## The file

A CSV with a header row and one row per holder. The sample used throughout this page is
[`samples/register-sample.csv`](./samples/register-sample.csv) (use **Download raw file** on
GitHub). The **Blank template** link under the file picker downloads the header row alone.

### Columns

Only `holder_id` and `units` are required. Each column is found under any of these names:

| Column        | Required | Also accepted as                                          |
| ------------- | -------- | --------------------------------------------------------- |
| `holder_id`   | yes      | `holder`, `investor_id`, `account_id`, `id`               |
| `units`       | yes      | `balance`, `shares`, `quantity`, `holding`                |
| `holder_name` | no       | `name`, `investor_name`                                   |
| `account`     | no       | `address`, `stellar_address`, `wallet`, `stellar_account` |
| `status`      | no       | `state`                                                   |

- Header names are trimmed and lower-cased, and spaces and hyphens become underscores, so
  `Holder ID` and `Stellar-Address` work. If a file has two names for one column, the one higher
  in the table is used (`holder_id` beats `id`). Other columns are ignored.
- The file is comma separated. A semicolon-separated export is not split into columns, and is
  refused with `register CSV needs a holder_id column and a units column`. Save it as comma
  separated first. Quoted fields (`"Smith, J."`), doubled quotes, Windows line endings and a byte
  order mark are all fine.

### How each cell is read

- **`units`** is a decimal in whole units, such as `5000` or `3000.5`. A thousands separator is
  accepted when it is a comma in groups of three (`5,000`). A zero is fine. A negative number, an
  empty cell, text (`12abc`), a space as separator (`5 000`) or more decimal places than the asset
  has is turned away, never rounded. A classic Stellar asset has 7 decimal places.
- **`account`** is the holder's Stellar address. Several holders can share one account, as nominee
  or omnibus accounts do: Concord adds their rows together before comparing with the chain. A
  holder with no account is not dropped. It is listed as an **Unmapped holder**, because Concord
  cannot check a holder it cannot find on the chain.
- **`status`** is `active` or `frozen`, in any capitals. `authorized`, `authorised` and `open` also
  read as active, and `restricted`, `blocked` and `suspended` as frozen. An empty cell means no
  status to compare. Anything else turns the row away.
- **`holder_id`** must not be empty.

### The sample file

`samples/register-sample.csv` holds the seven rows that `pnpm demo:testnet` writes for its
practice asset (see the [testnet walkthrough](./demo-testnet.md)): five accounts, one of them a
nominee account shared by two holders (`H004A` and `H004B`), and one holder, `H006`, with no
account.

The addresses are the only difference. The demo script makes fresh keys on every run, so no fixed
file can hold the addresses of your run. The ones in the sample are placeholders made for this page,
with keys that are not secret, so do not send anything to them. To reconcile against your own demo
run, import the `register.csv` the script writes to `data/demo/` instead. It has the same rows with
your run's addresses. Put the paying agent under **Addresses kept off the register** when you watch
the asset, as the walkthrough says, or you get one extra break for an address the register never
names.

## Importing it

### In the dashboard

Open the asset, then **Reconciliation**. With no register imported yet the form is under the
empty state. Afterwards, press **Import register** to open it.

![The register import form with register-sample.csv chosen and the as-of time set to 30 October 2026, 17:00 in Lagos](./img/import-form.png)

1. Choose the file under **Register export**.
2. Set **Register as of**. It starts at the current time, so change it. The next section explains
   what to put there.
3. Press **Import and reconcile**.

Importing a register runs a reconciliation straight away. Nothing reconciles on a timer.

### From the command line

```sh
pnpm concord register ACMEF ./register-sample.csv --as-of 2026-10-30T16:00:00Z
```

`--as-of` is required and takes an ISO time down to the second. End it with `Z` for UTC, or with an
offset such as `+01:00`. A time with neither is read in the time zone of the machine running
Concord, which is rarely what you meant. The command prints
`register 1: 7 positions, 0 rejected rows`, then one line for each rejected row, then the
reconciliation. Add `--fail-on-breaks` to exit with status 2 when breaks are open. Every option is
in the [command-line reference](./cli.md#register-asset-file---as-of-iso).

## Choosing the "as of" time

### What it does

**Register as of** is the instant the register is true for. Concord works out every holder's
balance from the indexed ledger events as they stood at that instant (for a classic asset, starting
from the opening balances it took when you began watching it), and compares that with your file. An
event counts if its ledger closed at or before the as-of time, so one that closed at that
exact instant is included. Nothing after it counts.

So the time belongs to the register, not to the day you export it. Export the file on Monday for
a Friday cut-off and the as-of time is Friday's cut-off.

### End-of-day registers

A register "as at close of business" lists holdings after that day's transfers were booked. Use
the moment your transfer agent stops counting, in the transfer agent's time zone, not the minute
you pressed export. Stellar does not stop at five o'clock. If you enter the export time instead, a
transfer made after the cut-off is on the chain side and not in the file, and it shows up as a
break that is only a matter of timing.

- The picker works to the minute and has no seconds. For a cut-off like 23:59:59, use the command
  line with the exact second. Choosing 23:59 leaves out the last 59 seconds of the day.
- A transfer that closed at exactly the as-of instant counts. A cut-off written as midnight
  therefore includes anything that closed at that very second.

### Time zones

The picker takes a time in the **time zone of the computer running the browser**, which may not be
your transfer agent's. The form says which one under the field (in the screenshot,
`Your local time (Africa/Lagos)`). Concord converts it to UTC when you press the button, and every
table in the dashboard shows UTC. After importing, check the **As of** column of **Imported
registers**, or the Reconciliation selector, against the cut-off you meant.

| Cut-off                         | Picker set to      | Stored as (UTC)        |
| ------------------------------- | ------------------ | ---------------------- |
| Lagos (no daylight saving)      | 30 Oct 2026, 17:00 | `2026-10-30T16:00:00Z` |
| London, summer time             | 23 Oct 2026, 17:00 | `2026-10-23T16:00:00Z` |
| London, winter time             | 30 Oct 2026, 17:00 | `2026-10-30T17:00:00Z` |
| New York, before clocks go back | 30 Oct 2026, 17:00 | `2026-10-30T21:00:00Z` |
| New York, after clocks go back  | 2 Nov 2026, 17:00  | `2026-11-02T22:00:00Z` |
| Kolkata (no daylight saving)    | 30 Oct 2026, 17:00 | `2026-10-30T11:30:00Z` |

The same 17:00 is a different UTC time in London a week apart, and in New York either side of the
weekend the clocks changed. That is why a register that always closes at 17:00 local cannot use one
fixed UTC time all year. These conversions were taken from Chrome with the browser's time zone set
to each city.

Two hours a year are ambiguous, and the picker cannot say which one you mean. In Chrome:

- When clocks go back, a time such as 01:30 happens twice. New York on 1 November 2026 gave
  `2026-11-01T05:30:00Z`, the first one. The second 01:30 (06:30 UTC) cannot be chosen in the picker.
- When clocks go forward, a time such as 02:30 does not exist. New York on 8 March 2026 gave
  `2026-03-08T07:30:00Z`, which is 03:30 local, an hour later than typed.

If your cut-off falls in either hour, or the person importing sits in a different time zone from the
transfer agent, use the command line with an explicit UTC time. Other browsers may handle those two
hours differently.

### When the time is refused

An as-of time more than five minutes ahead of the server's clock is refused with
`asOf cannot be more than 5 minutes in the future`. The form's starting value, the current minute,
is never ahead.

## "Chain behind" and the other warnings

Before it compares, Concord asks the chain for anything new. If the newest ledger it has indexed
closed before the as-of time, the result carries this warning above the figures:

> Chain is indexed to 2026-11-11T16:00:00.000Z, before the register's as-of time; later activity is
> not reflected

That is what **chain behind** means: Concord cannot see the part of the day between its last
ledger and your cut-off, so a transfer in that gap is missing from the chain side. A difference
caused only by that transfer shows as a break even though the books may be right. It typically
happens when the as-of time is the present moment, or when the indexer is behind or failing. The
time under **Indexed to ledger** in the header, and any red indexing note below it, tell you which.
When the refresh itself failed, a second warning says `Could not refresh from the chain` and why.

Wait until the time under **Indexed to ledger** passes your as-of time, then press **Re-run**. The
old run stays in the selector, and the new run is recorded as not behind. The audit export records
`Chain behind register: yes` or `no` for every run, so a reviewer can tell the two apart.

A second warning appears when the as-of time is earlier than the first event Concord has indexed
(or, for a contract token, the start of the history the network still keeps):

> Register as-of time (2026-10-20T09:00:00.000Z) is earlier than history start
> (2026-10-29T11:20:00.000Z); activity before history start is not reflected

For how opening balances and history start are set, see [baselines](./baselines.md).

## Reading the result

![The Reconciliation tab after importing the sample: five open breaks, 10,100 units on chain against 10,200 on the register](./img/import-result.png)

_Both screenshots were taken against a local test chain holding the demo asset's balances as they
stand at the register's as-of time. The dates and ledger numbers are placeholders._

The figures are units on chain, units on the register, the supply difference (chain minus register),
how many positions matched, and the open breaks. Here the sample file meets the demo asset, with the
paying agent kept off the register, and gives five breaks:

| Break             | Subject     | Chain         | Register      | Why                                                                                                                                           |
| ----------------- | ----------- | ------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Quantity mismatch | `H001`      | 4,600         | 5,000         | The register still has the original 5,000. The chain shows the 400 units that holder sent on.                                                 |
| Quantity mismatch | `H002`      | 3,400         | 3,000         | The other side of that transfer: 400 arrived on the chain and the register never posted it. One transfer is two breaks, one for each account. |
| Status mismatch   | `H003`      | 1,500, frozen | 1,500, active | The issuer froze the account and the register still says `active`. The units agree, so the difference column reads 0.                         |
| Unmapped holder   | `H006`      | n/a           | 100           | The register has 100 units and no account to look for them in.                                                                                |
| Supply mismatch   | whole asset | 10,100        | 10,200        | The 400-unit pair cancels, so what is left is the 100 units of `H006`, which the register has and the chain has nowhere.                      |

Two positions matched: `H004`, whose rows `H004A` and `H004B` add up to the account's 400, and
`H005`. The [testnet walkthrough](./demo-testnet.md#51-positions-after-the-register-import) explains
how the script plants each of these. A break is closed by signing it off with a note, as
[Reading and signing off breaks](./user-guide.md#reading-and-signing-off-breaks) describes, or by
correcting the register and importing it again.

## Rows that were not loaded

A row that cannot be read does not stop the import. It is skipped, the others are loaded, and it
is reported in three places: a warning above the figures (`5 rows of the register not loaded`, open
when there are five or fewer), the **Rows not loaded** count in **Imported registers** (hover it for
the list), and the command line, which prints them under the summary line. Each shows the line and
the reason. A file with one bad row of each kind reports:

| Line | Reason shown                                   | What was wrong                             |
| ---- | ---------------------------------------------- | ------------------------------------------ |
| 4    | `missing holder_id`                            | The first cell was empty.                  |
| 5    | `negative units`                               | `-5`.                                      |
| 6    | `"1.123456789" has more than 7 decimal places` | More precision than the asset has.         |
| 7    | `not a decimal amount: "12abc"`                | Text, or an empty cell, in `units`.        |
| 8    | `unknown status "pending"`                     | A status other than the ones listed above. |

The line number counts the header as line 1 and **leaves out blank lines**. With a blank line above
a bad row, the number is one lower than the row's place in a text editor.

Some faults refuse the whole file, with a message and nothing loaded:

- `register CSV needs a holder_id column and a units column`. A column is missing or has a name
  that is not in the table above, or the file is not comma separated.
- `duplicate column "units" (columns 2 and 3)`. Two columns have the same name once spaces and
  capitals are ignored.
- `register has no usable rows`. Every row was turned away, or there is only a header.
- `unterminated quoted field`, or `unexpected character after closing quote at line 2, column 5`.
  A quote is open or misplaced.

## Importing again

- The same file at the same as-of time is not added twice. The command line says
  `already imported`, and the result you see is the register's latest reconciliation.
- A changed file, or the same file at a different as-of time, is a new register and gets its own
  run. The selector at the top of the tab switches between runs. `pnpm concord reconcile` without
  `--register` uses the register with the latest as-of time, and the newest import when two share
  a time.
- **Re-run** reads the chain as it stands now and compares it with the register that run used.
- Deleting a register, under **Imported registers**, also deletes the runs against it.

## Where next

- [Dashboard user guide](./user-guide.md) for the other tabs and for signing off breaks.
- [Testnet walkthrough](./demo-testnet.md) for the practice asset behind the sample.
- [Breaks reference](./breaks.md) for every break type.
- [Command-line reference](./cli.md) for scripted and scheduled imports.
