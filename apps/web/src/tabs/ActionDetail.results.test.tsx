import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Action, AssetSummary, Break } from "../api";
import { mockApi } from "../test/mockApi";
import { Actions } from "./Actions";

vi.mock("../session", () => ({
  useMe: () => ({
    user: { id: "u1", email: "owner@example.com", name: "Owner", hasPassword: true, hasGoogle: false },
    org: { id: "org-1", name: "Test workspace" },
    role: "owner",
    orgs: [],
  }),
}));

/**
 * The corporate actions tab: a list of dividends, splits and redemptions, and under it the detail of
 * the one picked. The detail has three shapes. A scheduled action has no result yet, so it shows a
 * notice and no figures. A clean result shows the figures with nothing to fix. A breaking result adds
 * the breaks and marks the figures that differ. "Reconcile again" posts to the server and refreshes.
 */

const ASSET_ID = `C${"A".repeat(55)}`;

const asset: AssetSummary = {
  id: ASSET_ID,
  network: "mainnet",
  code: "BOND",
  issuer: `G${"A".repeat(54)}B`,
  name: "Example Bond 2030",
  decimals: 7,
  state: "ready",
  startMode: "baseline",
  syncedLedger: 250,
  syncedAt: "2026-06-01T10:00:00.000Z",
  ignore: [],
  supply: "1000",
  holderCount: 2,
  eventCount: 4,
  incomplete: false,
  lastRun: null,
  openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
};

const HOLDER_1 = `G${"B".repeat(54)}C`;
const HOLDER_2 = `G${"C".repeat(54)}D`;
const HOLDER_3 = `G${"D".repeat(54)}E`;
const SHORT_1 = "GBBBB…BBBBC";
const SHORT_2 = "GCCCC…CCCCD";
const SHORT_3 = "GDDDD…DDDDE";
const TX_1 = "1111aaaa".repeat(8);
const TX_2 = "2222bbbb".repeat(8);

const record = "2026-06-01T00:00:00.000Z";

const scheduled: Action = {
  id: 1,
  type: "dividend",
  label: "Q3 coupon",
  recordTime: "2026-09-30T00:00:00.000Z",
  params: { ratePerUnit: "0.01" },
  state: "scheduled",
  reconciledAt: null,
  snapshot: null,
  result: null,
  openBreaks: 0,
};

function line(address: string, over: Partial<NonNullable<Action["result"]>["lines"][number]> = {}) {
  return {
    address,
    basis: "100",
    expected: "1",
    observed: "1",
    difference: "0",
    txHashes: [] as string[],
    status: "ok",
    ...over,
  };
}

function breakOf(over: Partial<Break>): Break {
  return {
    scope: "distribution",
    type: "MISSING",
    severity: "high",
    key: "dist:1",
    fingerprint: "fp-1",
    message: "The holder was not paid.",
    address: HOLDER_2,
    expected: "2",
    observed: "0",
    difference: "-2",
    noteScope: "distribution",
    status: "open",
    note: null,
    noteAuthor: null,
    noteAt: null,
    noteStale: false,
    ...over,
  };
}

function result(over: Partial<NonNullable<Action["result"]>>): NonNullable<Action["result"]> {
  return {
    reconciledThrough: "2026-06-02T08:15:30.000Z",
    warnings: [],
    flowAsset: { id: "EURC-ISSUER", code: "EURC" },
    summary: { holders: 2, expectedTotal: "300", observedTotal: "300", difference: "0", breakCount: 0 },
    lines: [],
    breaks: [],
    ...over,
  };
}

const clean: Action = {
  id: 2,
  type: "dividend",
  label: "Q2 coupon",
  recordTime: record,
  params: { ratePerUnit: "0.01" },
  state: "clean",
  reconciledAt: "2026-06-02T08:00:00.000Z",
  snapshot: { ledger: 250, takenAt: record, holderCount: 2 },
  result: result({
    summary: {
      holders: 2,
      expectedTotal: "3,000".replace(",", ""),
      observedTotal: "3000",
      difference: "0",
      breakCount: 0,
    },
    lines: [
      line(HOLDER_1, { basis: "1000", expected: "2000", observed: "2000", txHashes: [TX_1] }),
      line(HOLDER_2, { basis: "500", expected: "1000", observed: "1000" }),
    ],
  }),
  openBreaks: 0,
};

const breaking: Action = {
  id: 3,
  type: "dividend",
  label: "Q1 coupon",
  recordTime: record,
  params: { ratePerUnit: "0.01" },
  state: "breaks",
  reconciledAt: "2026-06-02T08:00:00.000Z",
  snapshot: { ledger: 240, takenAt: record, holderCount: 3 },
  result: result({
    summary: { holders: 3, expectedTotal: "7500", observedTotal: "5000", difference: "-2500", breakCount: 3 },
    lines: [
      line(HOLDER_1, {
        basis: "1000",
        expected: "2000",
        observed: "1000",
        difference: "-1000",
        status: "SHORT",
        txHashes: [TX_1, TX_2],
      }),
      line(HOLDER_2, {
        basis: "500",
        expected: "1500",
        observed: "0",
        difference: "-1500",
        status: "MISSING",
        txHashes: [],
      }),
      line(HOLDER_3, {
        basis: "0",
        expected: "0",
        observed: "4000",
        difference: "4000",
        status: "UNEXPECTED",
        txHashes: [TX_2],
      }),
    ],
    breaks: [
      breakOf({
        key: "dist:short",
        fingerprint: "fp-s",
        type: "SHORT",
        address: HOLDER_1,
        message: "Paid less than owed.",
      }),
      breakOf({ key: "dist:missing", fingerprint: "fp-m", type: "MISSING", address: HOLDER_2, message: "Not paid." }),
      breakOf({
        key: "dist:unexpected",
        fingerprint: "fp-u",
        type: "UNEXPECTED",
        address: HOLDER_3,
        message: "Paid without a record.",
      }),
    ],
  }),
  // Three breaks were found and one has since been signed off.
  openBreaks: 2,
};

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

type Routes = Parameters<typeof mockApi>[0];

/** The tab with `actions` on the server, plus any extra routes. */
function open(actions: Action[], extra: Routes = {}, onChange = vi.fn()) {
  const api = mockApi({ [`GET /assets/${ASSET_ID}/actions`]: actions, ...extra });
  cleanup = api.cleanup;
  render(<Actions asset={asset} assets={[asset]} onChange={onChange} />);
  return { api, onChange };
}

/** The figure under a label in the row of figures. */
function figure(label: string): HTMLElement {
  const term = screen.getAllByText(label).find((el) => el.tagName === "DT");
  if (!term) throw new Error(`No figure labelled ${label}`);
  return term.nextElementSibling as HTMLElement;
}

const detail = (label: string) => screen.findByRole("heading", { level: 3, name: label });
const entitlements = () => within(screen.getByRole("heading", { name: "Entitlements" }).closest("section")!);
const entitlementRow = (short: string) =>
  entitlements()
    .getByRole("button", { name: new RegExp(short) })
    .closest("tr")!;

describe("a scheduled action", () => {
  it("says the chain has not reached the record time, and shows no figures and no entitlements", async () => {
    open([scheduled]);
    await detail("Q3 coupon");

    expect(screen.getByText(/The indexed chain has not reached the record time yet/)).toBeInTheDocument();
    expect(screen.queryByText("Difference")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Expected \(/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Entitlements" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Breaks" })).not.toBeInTheDocument();
  });

  it("names the action and its record time, with no snapshot to report", async () => {
    open([scheduled]);
    await detail("Q3 coupon");
    expect(screen.getByText(/^Record 2026-09-30 00:00:00 UTC$/)).toBeInTheDocument();
    expect(screen.queryByText(/snapshot at ledger/)).not.toBeInTheDocument();
  });

  it("shows Scheduled in the list and still offers Reconcile again", async () => {
    open([scheduled]);
    await detail("Q3 coupon");
    expect(within(screen.getByRole("table")).getByText("Scheduled")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reconcile again" })).toBeEnabled();
  });
});

describe("a clean result", () => {
  it("shows the Clean badge and the snapshot it was taken from", async () => {
    open([clean]);
    await detail("Q2 coupon");
    expect(within(figure("Result").parentElement!).getByText("Clean")).toBeInTheDocument();
    expect(
      screen.getByText(/Record 2026-06-01 00:00:00 UTC, snapshot at ledger 250 with 2 holders/),
    ).toBeInTheDocument();
  });

  it("shows expected equal to observed, labelled with the flow asset code", async () => {
    open([clean]);
    await detail("Q2 coupon");
    expect(figure("Expected (EURC)")).toHaveTextContent("3,000");
    expect(figure("Observed (EURC)")).toHaveTextContent("3,000");
    expect(figure("Expected (EURC)").textContent).toBe(figure("Observed (EURC)").textContent);
    // The code comes from the result, not from a fixed word.
    expect(screen.queryByText("Expected (USDC)")).not.toBeInTheDocument();
  });

  it("shows a difference of 0 with no warning colour, and no open breaks in the ok colour", async () => {
    open([clean]);
    await detail("Q2 coupon");
    expect(figure("Difference")).toHaveTextContent(/^0$/);
    expect(figure("Difference")).not.toHaveClass("text-bad");
    expect(figure("Difference").querySelector(".text-bad")).toBeNull();
    expect(figure("Open breaks")).toHaveTextContent("0");
    expect(figure("Open breaks")).toHaveClass("text-ok");
  });

  it("has no Breaks section", async () => {
    open([clean]);
    await detail("Q2 coupon");
    expect(screen.queryByRole("heading", { name: "Breaks" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review" })).not.toBeInTheDocument();
  });

  it("lists each holder's entitlement with Matched, and a link to each transaction", async () => {
    open([clean]);
    await detail("Q2 coupon");
    expect(screen.queryByText(/Nobody held units/)).not.toBeInTheDocument();
    const first = within(entitlementRow(SHORT_1));
    expect(first.getByText("Matched")).toBeInTheDocument();
    expect(first.getByText("1,000")).toBeInTheDocument();
    expect(first.getAllByText("2,000")).toHaveLength(2);
    expect(first.getByRole("link", { name: TX_1.slice(0, 8) })).toHaveAttribute("title", TX_1);
    // A holder with no transaction has no link in that row.
    expect(
      within(entitlementRow(SHORT_2))
        .queryAllByRole("link")
        .filter((a) => a.getAttribute("href")?.includes("/tx/")),
    ).toEqual([]);
  });

  it("says when the chain was read to, in UTC", async () => {
    open([clean]);
    await detail("Q2 coupon");
    expect(screen.getByText("Chain read through 2026-06-02 08:15:30 UTC")).toBeInTheDocument();
  });

  it("says never when the chain was not read", async () => {
    open([{ ...clean, result: result({ ...clean.result!, reconciledThrough: null }) }]);
    await detail("Q2 coupon");
    expect(screen.getByText("Chain read through never")).toBeInTheDocument();
  });

  it("says nothing was due when nobody held units at the record time", async () => {
    open([{ ...clean, result: result({ lines: [] }) }]);
    await detail("Q2 coupon");
    expect(screen.getByText("Nobody held units at the record time, so nothing was due.")).toBeInTheDocument();
  });

  it("shows the warnings the reconciliation raised", async () => {
    open([
      {
        ...clean,
        result: result({
          ...clean.result!,
          warnings: ["The chain read stopped at ledger 250.", "One payer was not recognised."],
        }),
      },
    ]);
    await detail("Q2 coupon");
    expect(screen.getByText("The chain read stopped at ledger 250.")).toBeInTheDocument();
    expect(screen.getByText("One payer was not recognised.")).toBeInTheDocument();
  });
});

describe("a breaking result", () => {
  it("shows the Breaks badge, and the breaks above the entitlements", async () => {
    open([breaking]);
    await detail("Q1 coupon");
    expect(within(figure("Result").parentElement!).getByText("Breaks")).toBeInTheDocument();

    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(["Snapshot (3 holders)", "Breaks", "Entitlements"]);
  });

  it("labels the figures with the flow asset code and shows expected, observed and the difference", async () => {
    open([breaking]);
    await detail("Q1 coupon");
    expect(figure("Expected (EURC)")).toHaveTextContent("7,500");
    expect(figure("Observed (EURC)")).toHaveTextContent("5,000");
    expect(figure("Difference")).toHaveTextContent("-2,500");
  });

  it("marks the difference and the open breaks in the warning colour", async () => {
    open([breaking]);
    await detail("Q1 coupon");
    expect(figure("Difference")).toHaveClass("text-bad");
    expect(figure("Open breaks")).toHaveTextContent(/^2$/);
    expect(figure("Open breaks")).toHaveClass("text-bad");
    expect(figure("Open breaks")).not.toHaveClass("text-ok");
  });

  it("gives each holder a Short, Missing or Unexpected badge", async () => {
    open([breaking]);
    await detail("Q1 coupon");
    expect(within(entitlementRow(SHORT_1)).getByText("Short")).toBeInTheDocument();
    expect(within(entitlementRow(SHORT_2)).getByText("Missing")).toBeInTheDocument();
    expect(within(entitlementRow(SHORT_3)).getByText("Unexpected")).toBeInTheDocument();
  });

  it("signs each holder's difference, and shows a shortfall and an excess in the warning colour", async () => {
    open([breaking]);
    await detail("Q1 coupon");
    const short = within(entitlementRow(SHORT_1)).getByText("-1,000");
    expect(short).toHaveClass("text-bad");
    const excess = within(entitlementRow(SHORT_3)).getByText("+4,000");
    expect(excess).toHaveClass("text-bad");
  });

  it("links every transaction of a holder, and only theirs", async () => {
    open([breaking]);
    await detail("Q1 coupon");
    const txLinks = (row: HTMLElement) =>
      within(row)
        .queryAllByRole("link")
        .filter((a) => a.getAttribute("href")?.includes("/tx/"));

    const first = txLinks(entitlementRow(SHORT_1));
    expect(first.map((a) => a.getAttribute("title"))).toEqual([TX_1, TX_2]);
    expect(first[0]!.getAttribute("href")).toMatch(new RegExp(`/tx/${TX_1}$`));
    expect(first[1]!.getAttribute("href")).toMatch(new RegExp(`/tx/${TX_2}$`));
    expect(txLinks(entitlementRow(SHORT_2))).toEqual([]);
    expect(txLinks(entitlementRow(SHORT_3)).map((a) => a.getAttribute("title"))).toEqual([TX_2]);
  });

  it("lists every break with its type and message once opened, and counts them in the Breaks table", async () => {
    open([breaking]);
    await detail("Q1 coupon");
    const breaks = within(screen.getByRole("heading", { name: "Breaks" }).closest("section")!);
    expect(breaks.getByText("Short")).toBeInTheDocument();
    expect(breaks.getByText("Missing")).toBeInTheDocument();
    expect(breaks.getByText("Unexpected")).toBeInTheDocument();
    expect(breaks.getAllByRole("button", { name: "Review" })).toHaveLength(3);
    // The break table compares Expected with Observed for distribution breaks.
    expect(breaks.getByRole("columnheader", { name: "Expected" })).toBeInTheDocument();
    expect(breaks.getByRole("columnheader", { name: "Observed" })).toBeInTheDocument();
  });

  it("signs a difference in the figures when the ledger paid out more than was owed", async () => {
    const over: Action = {
      ...breaking,
      result: result({
        ...breaking.result!,
        summary: { holders: 3, expectedTotal: "5000", observedTotal: "5500", difference: "500", breakCount: 1 },
      }),
    };
    open([over]);
    await detail("Q1 coupon");
    expect(figure("Difference")).toHaveTextContent(/^\+500$/);
    expect(figure("Difference")).toHaveClass("text-bad");
  });

  it("shows each holder's record holding, expected and observed", async () => {
    open([breaking]);
    await detail("Q1 coupon");
    const cells = (short: string) =>
      within(entitlementRow(short))
        .getAllByRole("cell")
        .map((c) => c.textContent);
    // Holder, record holding, expected, observed, difference, result, transactions.
    expect(cells(SHORT_1).slice(1, 5)).toEqual(["1,000", "2,000", "1,000", "-1,000"]);
    expect(cells(SHORT_2).slice(1, 5)).toEqual(["500", "1,500", "0", "-1,500"]);
    expect(cells(SHORT_3).slice(1, 5)).toEqual(["0", "0", "4,000", "+4,000"]);
  });

  it("does not say nobody held units when there are entitlement lines", async () => {
    open([breaking]);
    await detail("Q1 coupon");
    expect(screen.queryByText(/Nobody held units/)).not.toBeInTheDocument();
  });

  it("sends a sign-off from the break table to this asset, then reloads the list", async () => {
    const { api, onChange } = open([breaking], { [`PUT /assets/${ASSET_ID}/notes`]: {} });
    await detail("Q1 coupon");
    const breaks = within(screen.getByRole("heading", { name: "Breaks" }).closest("section")!);
    await userEvent.click(breaks.getAllByRole("button", { name: "Review" })[0]!);
    await userEvent.type(screen.getByLabelText(/^Note/), "Chased the paying agent");
    await userEvent.click(screen.getByRole("button", { name: "Acknowledge" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    const put = api.calls.find((c) => c.method === "PUT");
    expect(put).toMatchObject({
      path: `/assets/${ASSET_ID}/notes`,
      body: { key: "dist:short", status: "acknowledged" },
    });
    await waitFor(() =>
      expect(api.calls.filter((c) => c.method === "GET" && c.path.endsWith("/actions"))).toHaveLength(2),
    );
  });

  it("shows the time the chain was read to", async () => {
    open([breaking]);
    await detail("Q1 coupon");
    expect(screen.getByText(/^Chain read through 2026-06-02 08:15:30 UTC$/)).toBeInTheDocument();
    expect(screen.getByText(/snapshot at ledger 240 with 3 holders/)).toBeInTheDocument();
  });
});

describe("Reconcile again", () => {
  const reconcile = `POST /actions/${breaking.id}/reconcile`;

  it("posts to the action's reconcile route with no body, then reloads the list and tells the page", async () => {
    const { api, onChange } = open([breaking], { [reconcile]: {} });
    await detail("Q1 coupon");
    expect(api.calls.filter((c) => c.method === "GET")).toHaveLength(1);

    await userEvent.click(screen.getByRole("button", { name: "Reconcile again" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    const posts = api.calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ method: "POST", path: `/actions/${breaking.id}/reconcile`, body: undefined });
    // The list is read again, so the new result is what the tab shows.
    await waitFor(() =>
      expect(api.calls.filter((c) => c.method === "GET" && c.path.endsWith("/actions"))).toHaveLength(2),
    );
  });

  it("shows the new result once the list is read again", async () => {
    let current: Action = breaking;
    const { onChange } = open([], {
      [`GET /assets/${ASSET_ID}/actions`]: { handler: () => [current] },
      [reconcile]: {
        handler: () => {
          current = { ...clean, id: breaking.id, label: breaking.label };
          return {};
        },
      },
    });
    await detail("Q1 coupon");
    expect(figure("Open breaks")).toHaveTextContent(/^2$/);

    await userEvent.click(screen.getByRole("button", { name: "Reconcile again" }));

    await waitFor(() => expect(figure("Open breaks")).toHaveTextContent("0"));
    expect(screen.queryByRole("heading", { name: "Breaks" })).not.toBeInTheDocument();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("is disabled and marked busy while the request is open", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { onChange } = open([breaking], {
      [reconcile]: {
        handler: async () => {
          await held;
          return {};
        },
      },
    });
    await detail("Q1 coupon");
    await userEvent.click(screen.getByRole("button", { name: "Reconcile again" }));

    const button = screen.getByRole("button", { name: "Reconcile again" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(onChange).not.toHaveBeenCalled();

    release();
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Reconcile again" })).toBeEnabled());
  });

  it("shows the server's message and does not reload when the request fails", async () => {
    const { api, onChange } = open([breaking], {
      [reconcile]: { handler: () => ({ error: "The chain is behind the record time" }), status: 409 },
    });
    await detail("Q1 coupon");
    await userEvent.click(screen.getByRole("button", { name: "Reconcile again" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The chain is behind the record time");
    expect(onChange).not.toHaveBeenCalled();
    expect(api.calls.filter((c) => c.method === "GET")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Reconcile again" })).toBeEnabled();
  });

  it("works from a scheduled action too", async () => {
    const { api, onChange } = open([scheduled], { [`POST /actions/${scheduled.id}/reconcile`]: {} });
    await detail("Q3 coupon");
    await userEvent.click(screen.getByRole("button", { name: "Reconcile again" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(api.calls.find((c) => c.method === "POST")?.path).toBe(`/actions/${scheduled.id}/reconcile`);
  });
});

describe("the list", () => {
  it("shows the first action's detail to start with, and lists them all", async () => {
    open([clean, breaking, scheduled]);
    await detail("Q2 coupon");
    // The first table is the list; the entitlements table below it has no buttons that name an action.
    const list = within(screen.getAllByRole("table")[0]!);
    expect(list.getAllByRole("button").map((b) => b.textContent)).toEqual(["Q2 coupon", "Q1 coupon", "Q3 coupon"]);
  });

  it("does not show the empty state when there are actions", async () => {
    open([clean]);
    await detail("Q2 coupon");
    expect(screen.queryByText("No corporate actions yet")).not.toBeInTheDocument();
  });

  it("shows each action's type, record time, result and open breaks", async () => {
    open([breaking, { ...scheduled, type: "split", label: "2 for 1" }]);
    await detail("Q1 coupon");
    const rows = screen.getAllByRole("table")[0]!.querySelectorAll("tbody tr");
    expect(rows[0]).toHaveTextContent("Q1 coupon");
    expect(rows[0]).toHaveTextContent("dividend");
    expect(rows[0]).toHaveTextContent("2026-06-01 00:00:00 UTC");
    expect(rows[0]).toHaveTextContent("Breaks");
    expect(within(rows[0] as HTMLElement).getAllByRole("cell")[4]).toHaveTextContent(/^2$/);
    expect(rows[1]).toHaveTextContent("split");
    expect(rows[1]).toHaveTextContent("Scheduled");
  });

  it("switches the detail to the action that is picked, and back", async () => {
    open([clean, scheduled]);
    await detail("Q2 coupon");
    expect(screen.queryByText(/has not reached the record time/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Q3 coupon" }));
    await detail("Q3 coupon");
    expect(screen.getByText(/has not reached the record time/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Entitlements" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Q2 coupon" }));
    await detail("Q2 coupon");
    expect(screen.getByRole("heading", { name: "Entitlements" })).toBeInTheDocument();
  });

  it("picks the action when anywhere in its row is clicked", async () => {
    open([clean, scheduled]);
    await detail("Q2 coupon");
    await userEvent.click(screen.getByText("Scheduled"));
    await detail("Q3 coupon");
  });

  it("reconciles the action that is picked, not the first one", async () => {
    const { api } = open([clean, scheduled], { [`POST /actions/${scheduled.id}/reconcile`]: {} });
    await detail("Q2 coupon");
    await userEvent.click(screen.getByRole("button", { name: "Q3 coupon" }));
    await detail("Q3 coupon");
    await userEvent.click(screen.getByRole("button", { name: "Reconcile again" }));
    await waitFor(() => expect(api.calls.some((c) => c.method === "POST")).toBe(true));
    expect(api.calls.find((c) => c.method === "POST")?.path).toBe(`/actions/${scheduled.id}/reconcile`);
  });

  it("explains an empty list and offers to start one", async () => {
    open([]);
    expect(await screen.findByText("No corporate actions yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New action" })).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reconcile again" })).not.toBeInTheDocument();
  });

  it("shows a loading state until the list arrives", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    open([], {
      [`GET /assets/${ASSET_ID}/actions`]: {
        handler: async () => {
          await held;
          return [clean];
        },
      },
    });
    expect(screen.getByLabelText("Loading")).toBeInTheDocument();
    release();
    await detail("Q2 coupon");
    expect(screen.queryByLabelText("Loading")).not.toBeInTheDocument();
  });

  it("shows the server's message when the list cannot be read", async () => {
    open([], {
      [`GET /assets/${ASSET_ID}/actions`]: { handler: () => ({ error: "The index is rebuilding" }), status: 503 },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("The index is rebuilding");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
