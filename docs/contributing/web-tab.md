# Contributor Guide: Adding an Asset Tab to the Dashboard

An asset page in the dashboard has a row of tabs under the asset header: Reconciliation, Holdings,
Corporate actions, Controls, Events and Audit export. This guide shows how to add a seventh, using a
**Journal** tab that lists the journal entries of the asset as the worked example.

The Journal tab and its `GET /assets/:id/journal-entries` route are invented for this guide. The API
has no such route today (the journal can be imported and deleted, not listed). Swap in the route of
the tab you are actually building. If it needs a new route or new data, start with the table in
[`CONTRIBUTING.md`](../../CONTRIBUTING.md#where-changes-go) and the API side comes first.

Every snippet below was built into a working tree, typechecked, linted and run before it was written
down here.

---

## Overview of Touch Points

| What | Where | Edit |
|---|---|---|
| Response type | [`apps/web/src/api.ts`](../../apps/web/src/api.ts) | add an `interface` |
| The tab itself | `apps/web/src/tabs/Journal.tsx` | new file |
| Tab list | `TABS` in [`apps/web/src/App.tsx`](../../apps/web/src/App.tsx) | add one entry |
| Rendering | the list of `route.tab === "..."` lines in `Shell`, `App.tsx` | add one line, **with `key={asset.id}`** |
| Route parser | `useRoute()` in `App.tsx` | **no edit**, it reads `TABS` |
| Count badge | `badge()` in `Shell`, `App.tsx` | only if the tab shows a count |
| Tests | `apps/web/src/tabs/Journal.test.tsx` | new file |
| Docs and lists | `docs/web-routes.md`, `docs/user-guide.md`, `apps/web/e2e/a11y.spec.ts`, `CHANGELOG.md` | one line each |

---

## Step 1: Type the response (`apps/web/src/api.ts`)

Response types live in `api.ts` next to the others, not in the tab file. Add yours beside
`RunSummary`:

```ts
export interface JournalRow {
  ref: string;
  bookedAt: string; // ISO instant, shown with when()
  units: string; // a decimal string; never a number, see CONTRIBUTING "Rules that are easy to break"
}
```

Amounts are strings in the smallest sensible form the server sends. Do not parse them into
`number`. Show them with `<Units value={...} />`, which groups the digits.

---

## Step 2: Write the tab (`apps/web/src/tabs/Journal.tsx`)

A tab is a function component that takes the `asset` (an `AssetSummary`) and returns the page body.
It does not draw the header or the tab row; `Shell` does that. Load with `useLoad`, keyed by
`asset.id`, and handle the four states in the order below.

```tsx
import { api, type AssetSummary, type JournalRow } from "../api";
import { Button, Empty, ErrorNote, Skeleton, TableWrap, Units, useLoad, when } from "../ui";

export function Journal({ asset }: { asset: AssetSummary }) {
  const { data, error, loading, reload } = useLoad(
    () => api<JournalRow[]>(`/assets/${asset.id}/journal-entries`),
    [asset.id, asset.syncedLedger],
  );

  // Loading: only while there is nothing to show yet.
  if (loading && !data) return <Skeleton rows={8} />;

  // Failed with nothing to fall back on.
  if (!data) {
    return (
      <div className="flex flex-col items-start gap-3">
        <ErrorNote message={error ?? "The journal could not be loaded."} />
        <Button onClick={reload}>Try again</Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* A refresh failed, but the last good list is still on screen. */}
      {error && <ErrorNote message={`Showing the last journal loaded. ${error}`} />}
      {data.length === 0 ? (
        <Empty title="No journal entries">Import a journal on the Reconciliation tab and its entries are listed here.</Empty>
      ) : (
        <TableWrap>
          <table className="tbl">
            <thead>
              <tr>
                <th>Booked</th>
                <th>Reference</th>
                <th className="r">Units</th>
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <tr key={row.ref}>
                  <td className="whitespace-nowrap text-[13px]">{when(row.bookedAt)}</td>
                  <td className="num text-[13px]">{row.ref}</td>
                  <td className="r">
                    <Units value={row.units} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </div>
  );
}
```

### The `useLoad` pattern

`useLoad(load, deps)` (in [`ui.tsx`](../../apps/web/src/ui.tsx)) runs `load` on mount and whenever
anything in `deps` changes, and returns `{ data, error, loading, reload }`.

- **Always put `asset.id` in `deps`.** It is what makes the tab ask for the right asset.
- **Add `asset.syncedLedger`** when the data depends on what the indexer has read, so the tab
  refreshes as the shell polls for new ledgers (every 30 seconds, every 4 while an asset is still
  indexing). Leave it out for data that cannot change with indexing.
- Any other input that changes the request, such as a filter or a date, goes in `deps` too. Holdings
  does this with its "as of" field.
- `useLoad` keeps the last `data` while it reloads and after a failed reload. That is why the states
  above test `loading && !data` and `!data`, and not `loading` and `error` alone.

### The states, in order

| State | Condition | What to show |
|---|---|---|
| Loading | `loading && !data` | `<Skeleton rows={n} />` |
| Failed, nothing to show | `!data` | `<ErrorNote>` with the message, and a `Try again` button calling `reload` |
| Failed, list still there | `data && error` | an `<ErrorNote>` above the list saying it is the last one loaded |
| Empty | `data` with no rows | `<Empty title=...>` that says how rows get there |
| Loaded | otherwise | the content |

`ErrorNote` renders `role="alert"`, so a screen reader announces it. Use it for every error and use
plain wording that says what the user can do next.

### Actions inside a tab

A button that changes data (import, delete, re-run) uses `useAction()` from `ui.tsx` for its busy and
error state, shows its error with `ErrorNote`, and then calls both its own `reload` and the
`onChange` prop so the asset header and sidebar counts refresh. Controls and Reconciliation do this;
take the `onChange: () => void` prop in your signature and pass `onChange={reload}` from `Shell`
(see Step 3). A read-only tab like Journal takes no `onChange`.

---

## Step 3: Register the tab (`apps/web/src/App.tsx`)

Three small edits, all in `App.tsx`.

**1. Import it, next to the other tabs:**

```tsx
import { Journal } from "./tabs/Journal";
```

**2. Add it to `TABS`.** The order here is the order on screen. The first string is the URL segment
and the second is the label:

```tsx
const TABS = [
  ["reconciliation", "Reconciliation"],
  ["holdings", "Holdings"],
  ["actions", "Corporate actions"],
  ["controls", "Controls"],
  ["events", "Events"],
  ["journal", "Journal"],
  ["export", "Audit export"],
] as const;
```

`TabKey` is derived from this list, so the compiler now knows `"journal"` is a tab.

**3. Render it, with the asset id as the key:**

```tsx
{route.tab === "journal" && <Journal key={asset.id} asset={asset} />}
```

### Why `key={asset.id}`

Every tab in that list has `key={asset.id}`, and a new one must too. Opening another asset from the
sidebar keeps the same tab, so React sees the same component with a different `asset` prop and
reuses it. Two things then go wrong without the key:

- `useLoad` keeps its last `data` while it reloads, so the **previous asset's rows stay on screen**
  under the new asset's header until the new response arrives.
- Local state, such as a selected row, a typed filter or an open import form, **carries over** to an
  asset it does not belong to.

With the key, React throws the old instance away and the tab starts from nothing: a skeleton, then
the right data. If a tab has local state that should survive an asset change, that is a design
decision to raise in the issue first.

### The route parser needs no edit

`useRoute()` accepts a tab segment only if `TABS.some(([key]) => key === second)`, and falls back to
Reconciliation otherwise. Adding the entry to `TABS` is therefore enough for `#/a/<assetId>/journal`
to route. The sidebar asset links and the tab row build their `href` from the current `route.tab`,
so they carry the new tab too.

### The count badge (optional)

`badge(asset, key)` in `Shell` returns the number shown beside a tab name, and `0` for any tab it
does not know, so Journal shows none. If your tab should show a count of open items:

1. Add the count to `AssetSummary.openBreaks` in `api.ts` (it comes from the `/overview` response,
   so the API has to send it first).
2. Add a case to `badge()` returning it for your key.
3. Add it to the `open` sum in the sidebar link, which is what the asset's `aria-label` and red
   badge in the sidebar use.

The tab row builds the accessible name from the same number (`Controls, 2 open breaks`), so no other
markup changes.

---

## Step 4: Test the tab (`apps/web/src/tabs/Journal.test.tsx`)

Dashboard tests run in Vitest with jsdom. `mockApi` from [`src/test/mockApi.ts`](../../apps/web/src/test/mockApi.ts)
stubs `fetch`, answers the routes you list, and fails the test on any request you did not list.
Render the tab on its own with a minimal `AssetSummary`. Cover the loading, empty, loaded and failed
states, and the retry:

```tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { AssetSummary, JournalRow } from "../api";
import { mockApi, type MockApi } from "../test/mockApi";
import { Journal } from "./Journal";

const asset: AssetSummary = {
  id: "ASSET-ONE",
  network: "testnet",
  code: "TSTA",
  name: "TSTA token",
  decimals: 7,
  state: "ready",
  startMode: "ledger",
  syncedLedger: 200,
  ignore: [],
  supply: "10000000",
  holderCount: 3,
  eventCount: 12,
  incomplete: false,
  lastRun: null,
  openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
};

const rows: JournalRow[] = [{ ref: "JE-1", bookedAt: "2026-01-02T10:00:00.000Z", units: "1500" }];

let mock: MockApi;
afterEach(() => mock.cleanup());

describe("Journal tab", () => {
  it("shows a skeleton, then the entries", async () => {
    mock = mockApi({ "GET /assets/ASSET-ONE/journal-entries": rows });
    render(<Journal asset={asset} />);
    expect(screen.getByLabelText("Loading")).toBeInTheDocument();
    expect(await screen.findByText("JE-1")).toBeInTheDocument();
    expect(screen.getByText("2026-01-02 10:00:00 UTC")).toBeInTheDocument();
  });

  it("says so when there are no entries", async () => {
    mock = mockApi({ "GET /assets/ASSET-ONE/journal-entries": [] });
    render(<Journal asset={asset} />);
    expect(await screen.findByText("No journal entries")).toBeInTheDocument();
  });

  it("shows the error with a retry that loads the list", async () => {
    const user = userEvent.setup();
    let fail = true;
    mock = mockApi({
      "GET /assets/ASSET-ONE/journal-entries": {
        handler: () => (fail ? { error: "The index is behind." } : rows),
        get status() {
          return fail ? 503 : 200;
        },
      },
    });
    render(<Journal asset={asset} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("The index is behind.");

    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("JE-1")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
```

Notes on the helper:

- `mockApi` keys are `"METHOD /path"` without the `/api` prefix. A plain value or function answers
  with status 200; a `{ handler, status }` object sets the status. The `status` getter above lets one
  route fail first and succeed after the user retries.
- Call `mock.cleanup()` in `afterEach`, or the stubbed `fetch` leaks into the next test file's world.
- `src/test/setup.ts` clears `localStorage` and the URL hash around every test and unmounts what you
  rendered.
- To test that the route reaches the tab, render `<App />` with `window.location.hash =
  "#/a/<id>/journal"` and mock `/auth/config`, `/auth/session` and `/overview` as well.
  [`session.test.tsx`](../../apps/web/src/session.test.tsx) has the shape of the first two.
- If you change `useLoad`, `Skeleton` or `ErrorNote`, rerun the whole web suite; every tab leans on
  them.

Run just this file with `pnpm --filter @concord/web exec vitest run src/tabs/Journal.test.tsx`.

---

## Step 5: Update the lists that name the tabs

A new tab appears in a few places that are written by hand. Update each in the same pull request:

- [`docs/web-routes.md`](../web-routes.md): add a row to the routes table, for example
  `#/a/<assetId>/journal`.
- [`docs/user-guide.md`](../user-guide.md): the section is titled "The six tabs" and has one
  subsection per tab; change the count and add a subsection with a one-line pointer to the file.
- [`apps/web/e2e/a11y.spec.ts`](../../apps/web/e2e/a11y.spec.ts): add the tab to the `routes` list in
  the test named "overview, settings, and every asset tab have no serious or critical accessibility
  violations", so the new page is scanned with axe.
- [`CHANGELOG.md`](../../CHANGELOG.md): a new tab is user-visible; add a line under **Added** in
  `Unreleased`.

---

## Checklist

Before you push, in the repository root:

```sh
pnpm build && pnpm test && pnpm typecheck && pnpm lint
```

Then, as the pull request template asks, open the dashboard on `http://127.0.0.1:4401` (see
[`web-dev.md`](./web-dev.md)) and check:

- [ ] `#/a/<assetId>/<tab>` opens the tab, and a reload on that address stays on it
- [ ] the tab is highlighted in the row, and the sidebar asset links keep it when you click another asset
- [ ] switching to another asset shows a skeleton, not the previous asset's rows (`key={asset.id}`)
- [ ] loading, empty, loaded and failed states each look right; for the failure, stop the API
- [ ] it works with the keyboard alone and at a 390 px wide window
- [ ] no errors in the browser console, no failed requests you did not expect
