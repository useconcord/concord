import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Action, AssetSummary, Break, Run } from "./api";
import { BreakTable } from "./breaks";
import { useRouteQuery } from "./route";
import { Actions } from "./tabs/Actions";
import { Reconciliation } from "./tabs/Reconciliation";
import { mockApi, type MockApi } from "./test/mockApi";

vi.mock("./session", () => ({
  useMe: () => ({
    user: { id: "u1", email: "owner@example.com", name: "Owner", hasPassword: true, hasGoogle: false },
    org: { id: "org-1", name: "Test workspace" },
    role: "owner",
    orgs: [],
  }),
}));

/**
 * The selected run, action, break and position filters live in the address, so a link reopens what
 * its sender was looking at. Choosing something replaces the history entry rather than adding one.
 */

const ID = "ASSET";
const RECONCILIATION = `#/a/${ID}/reconciliation`;
const ACTIONS = `#/a/${ID}/actions`;
const HOLDER = `G${"B".repeat(55)}`;
const OTHER = `G${"C".repeat(55)}`;
const KEY = `QUANTITY_MISMATCH:${HOLDER}`;
const AS_OF = "2026-01-01T00:00:00.000Z";

const asset: AssetSummary = {
  id: ID,
  network: "testnet",
  code: "FUND",
  name: "Fund units",
  decimals: 7,
  state: "ready",
  startMode: "ledger",
  syncedLedger: 200,
  syncedAt: AS_OF,
  ignore: [],
  supply: "100",
  holderCount: 2,
  eventCount: 2,
  incomplete: false,
  lastRun: null,
  openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
};

function breakOf(key: string, message: string, scope = "position"): Break {
  return {
    scope,
    type: key.split(":")[0]!,
    severity: "high",
    key,
    fingerprint: `fp-${message}`,
    message,
    noteScope: scope,
    status: "open",
    note: null,
    noteAuthor: null,
    noteAt: null,
    noteStale: false,
  };
}

function run(id: number, breaks: Break[]): Run {
  return {
    id,
    asOf: `2026-01-0${id}T00:00:00.000Z`,
    createdAt: AS_OF,
    registerId: id,
    registerSha256: `sha-${id}`,
    chainLedger: 200,
    chainBehind: false,
    warnings: [],
    status: breaks.length ? "breaks" : "clean",
    summary: {
      chainSupply: "100",
      registerTotal: "100",
      supplyDifference: "0",
      unmappedUnits: "0",
      grossDifference: "0",
      chainHolders: 2,
      registerHolders: 2,
      lines: 2,
      matchedLines: 1,
      breakCount: breaks.length,
    },
    lines: [HOLDER, OTHER].map((address) => ({
      address,
      holderIds: [address === HOLDER ? "H-1" : "H-2"],
      chainUnits: "50",
      registerUnits: "50",
      difference: "0",
      chainStatus: null,
      registerStatus: null,
      matched: address === OTHER,
    })),
    movement: null,
    breaks,
    openBreaks: breaks.length,
  };
}

// The same holder is out in runs 1 and 2, so both have a break under the same key. Run 3 is clean.
const runs = [
  run(3, []),
  run(2, [breakOf(KEY, "Message in run two."), breakOf("SUPPLY_MISMATCH", "Supply in run two.")]),
  run(1, [breakOf(KEY, "Message in run one.")]),
];

function action(id: number, breaks: Break[]): Action {
  return {
    id,
    type: "dividend",
    label: `Coupon ${id}`,
    recordTime: AS_OF,
    params: {},
    state: breaks.length ? "breaks" : "clean",
    reconciledAt: AS_OF,
    snapshot: null,
    result: {
      reconciledThrough: AS_OF,
      warnings: [],
      flowAsset: { id: ID, code: "FUND" },
      summary: { holders: 1, expectedTotal: "1", observedTotal: "0", difference: "-1", breakCount: breaks.length },
      lines: [],
      breaks,
    },
    openBreaks: breaks.length,
  };
}

const UNPAID = `MISSING:${HOLDER}`;
const actions = [
  action(7, [breakOf(UNPAID, "Unpaid in seven.", "distribution")]),
  action(5, [breakOf(UNPAID, "Unpaid in five.", "distribution")]),
];

let mock: MockApi | undefined;
afterEach(() => {
  mock?.cleanup();
  mock = undefined;
  vi.restoreAllMocks();
});

/** Opens `hash` the way a pasted link does, before anything has rendered. */
function openRuns(hash: string, list: Run[] = runs) {
  window.location.hash = hash;
  mock = mockApi({
    [`GET /assets/${ID}/reconciliations`]: list.map(({ id, asOf, createdAt, status, openBreaks, summary }) => ({
      id,
      asOf,
      createdAt,
      status,
      openBreaks,
      summary,
    })),
    [`GET /assets/${ID}/registers`]: [],
    [`GET /assets/${ID}/events`]: [],
    ...Object.fromEntries(runs.map((r) => [`GET /reconciliations/${r.id}`, r])),
  });
  return render(<Reconciliation asset={asset} onChange={() => {}} />);
}

function openActions(hash: string) {
  window.location.hash = hash;
  mock = mockApi({ [`GET /assets/${ID}/actions`]: actions, [`GET /assets/${ID}/events`]: [] });
  return render(<Actions asset={asset} assets={[asset]} onChange={() => {}} />);
}

const picker = () => screen.findByRole("combobox", { name: "Reconciliation" });
const params = () => Object.fromEntries(new URLSearchParams(window.location.hash.split("?")[1] ?? ""));

describe("a link to a reconciliation", () => {
  it("reopens the run and expands the break", async () => {
    openRuns(`${RECONCILIATION}?run=2&break=${KEY}`);
    expect(await screen.findByText("Message in run two.")).toBeInTheDocument();
    expect(await picker()).toHaveValue("2");
    expect(screen.getAllByRole("button", { name: "Close" })).toHaveLength(1);
  });

  it("is written as selections are made, and works when opened again", async () => {
    const user = userEvent.setup();
    const first = openRuns(RECONCILIATION);
    await user.selectOptions(await picker(), "2");
    await user.click((await screen.findAllByRole("button", { name: "Review" }))[0]!);
    expect(window.location.hash).toBe(`${RECONCILIATION}?run=2&break=${KEY}`);

    const link = window.location.hash;
    first.unmount();
    mock?.cleanup();
    openRuns(link);
    expect(await screen.findByText("Message in run two.")).toBeInTheDocument();
  });

  it("names the run even when the break was opened on the default one", async () => {
    const user = userEvent.setup();
    // Without the run, the link would follow whichever run is latest when it is opened.
    openRuns(RECONCILIATION, [runs[1]!, runs[2]!]);
    await user.click((await screen.findAllByRole("button", { name: "Review" }))[0]!);
    expect(params()).toEqual({ run: "2", break: KEY });
  });

  it("drops the break when it is closed or another run is picked", async () => {
    const user = userEvent.setup();
    openRuns(`${RECONCILIATION}?run=2&break=${KEY}`);
    await user.click(await screen.findByRole("button", { name: "Close" }));
    expect(params()).toEqual({ run: "2" });

    await user.click(screen.getAllByRole("button", { name: "Review" })[0]!);
    await user.selectOptions(await picker(), "1");
    expect(params()).toEqual({ run: "1" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close" })).toBeNull());
  });

  it("follows another link pasted over the first", async () => {
    openRuns(`${RECONCILIATION}?run=2&break=${KEY}`);
    await screen.findByText("Message in run two.");
    act(() => {
      window.location.hash = `${RECONCILIATION}?run=1&break=${KEY}`;
    });
    expect(await screen.findByText("Message in run one.")).toBeInTheDocument();
    expect(screen.queryByText("Message in run two.")).toBeNull();
  });

  it("restores the position filters, and keeps them in the address", async () => {
    const user = userEvent.setup();
    openRuns(`${RECONCILIATION}?run=2&positions=all&q=h-2`);
    const search = await screen.findByRole("searchbox", { name: "Search positions" });
    expect(search).toHaveValue("h-2");
    const only = screen.getByRole("checkbox", { name: "Only unmatched" });
    expect(only).not.toBeChecked();
    expect(screen.getByText("H-2")).toBeInTheDocument();
    expect(screen.queryByText("H-1")).toBeNull();

    await user.clear(search);
    await user.type(search, "h 1&x");
    expect(search).toHaveValue("h 1&x");
    await user.click(only);
    await user.click(screen.getByRole("checkbox", { name: "Status mismatch" }));
    expect(params()).toEqual({ run: "2", q: "h 1&x", status: "mismatch" });
  });
});

describe("a link to something that is gone", () => {
  it.each(["99", "abc", "2.0", "-1"])("shows the latest run for run=%s, and does not open its break", async (id) => {
    // Run 2 does have a break under this key, but it is not the one the link was about.
    openRuns(`${RECONCILIATION}?run=${id}&break=${KEY}`, [runs[1]!, runs[2]!]);
    expect(await screen.findByText(/The reconciliation this link points to was not found/)).toBeInTheDocument();
    expect(await picker()).toHaveValue("2");
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("does not open the missing run's break when a filter is then changed", async () => {
    const user = userEvent.setup();
    openRuns(`${RECONCILIATION}?run=99&break=${KEY}`, [runs[1]!, runs[2]!]);
    await user.click(await screen.findByRole("checkbox", { name: "Only unmatched" }));
    expect(params()).toEqual({ run: "2", positions: "all" });
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("shows the run and says so when the break is not in it", async () => {
    openRuns(`${RECONCILIATION}?run=2&break=NOPE`);
    expect(await screen.findByText(/The break this link points to is not in this result/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("says so for a clean run too", async () => {
    openRuns(`${RECONCILIATION}?run=3&break=${KEY}`);
    expect(await screen.findByText("The books agree")).toBeInTheDocument();
    expect(screen.getByText(/The break this link points to is not in this result/)).toBeInTheDocument();
  });

  it("says nothing when the address names nothing", async () => {
    openRuns(RECONCILIATION);
    await picker();
    expect(screen.queryByText(/this link points to/)).toBeNull();
  });
});

describe("a link to a corporate action", () => {
  it("reopens the action and expands its break", async () => {
    openActions(`${ACTIONS}?action=5&break=${UNPAID}`);
    expect(await screen.findByRole("heading", { level: 3, name: "Coupon 5" })).toBeInTheDocument();
    expect(screen.getByText("Unpaid in five.")).toBeInTheDocument();
  });

  it("is written as an action and its break are picked", async () => {
    const user = userEvent.setup();
    openActions(ACTIONS);
    await user.click(await screen.findByRole("button", { name: "Review" }));
    expect(params()).toEqual({ action: "7", break: UNPAID });

    // Action 5 has a break under the same key, which must not open by itself.
    await user.click(screen.getByRole("button", { name: "Coupon 5" }));
    expect(params()).toEqual({ action: "5" });
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("shows the first action when the one named is gone, and does not open its break", async () => {
    openActions(`${ACTIONS}?action=99&break=${UNPAID}`);
    expect(await screen.findByText(/The corporate action this link points to was not found/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Coupon 7" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();

    // Picking the action shown instead must not open the missing action's break in it.
    await userEvent.setup().click(screen.getByRole("button", { name: "Coupon 7" }));
    expect(params()).toEqual({ action: "7" });
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });
});

describe("a break list on its own, as on the Controls tab", () => {
  it("opens the break in the address", () => {
    window.location.hash = `#/a/${ID}/controls?break=LATE_INSTRUCTION:1`;
    mock = mockApi({ [`GET /assets/${ID}/events`]: [] });
    render(<BreakTable assetId={ID} breaks={[breakOf("LATE_INSTRUCTION:1", "Late.")]} onChange={() => {}} />);
    const row = screen.getByRole("row", { name: /Late instruction/ });
    expect(within(row).getByRole("button", { name: "Close" })).toBeInTheDocument();
  });
});

describe("useRouteQuery", () => {
  it("replaces the history entry, so Back leaves the view", () => {
    window.location.hash = RECONCILIATION;
    const push = vi.spyOn(history, "pushState");
    const before = history.length;
    const { result } = renderHook(() => useRouteQuery());
    act(() => result.current[1]({ run: "1" }));
    act(() => result.current[1]({ run: "2", q: "a b" }));
    expect(result.current[0].get("q")).toBe("a b");
    act(() => result.current[1]({ q: "" }));
    expect(window.location.hash).toBe(`${RECONCILIATION}?run=2`);
    act(() => result.current[1]({ run: undefined }));
    expect(window.location.hash).toBe(RECONCILIATION);
    expect(history.length).toBe(before);
    expect(push).not.toHaveBeenCalled();
  });

  it("does not write to another page's address when a slow request finishes late", () => {
    window.location.hash = RECONCILIATION;
    const { result } = renderHook(() => useRouteQuery());
    const late = result.current[1];
    act(() => {
      window.location.hash = `#/a/${ID}/holdings`;
    });
    act(() => late({ run: "4" }));
    expect(window.location.hash).toBe(`#/a/${ID}/holdings`);
  });
});
