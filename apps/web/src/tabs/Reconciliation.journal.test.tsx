import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetSummary, JournalRow, RegisterFile, Run, RunSummary } from "../api";
import { mockApi, type MockApi } from "../test/mockApi";
import { Reconciliation } from "./Reconciliation";

/** The journal table (#824): what is loaded, what the last import overwrote, and deleting entries. */

const asset: AssetSummary = {
  id: "ast_1",
  network: "mainnet",
  code: "BENJI",
  name: "Benji Fund",
  decimals: 7,
  state: "ready",
  startMode: "baseline",
  ignore: [],
  supply: "1000",
  holderCount: 3,
  eventCount: 10,
  incomplete: false,
  lastRun: null,
  openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
};

const run = (id: number): Run => ({
  id,
  asOf: "2026-03-01T00:00:00.000Z",
  createdAt: "2026-03-01T00:00:05.000Z",
  registerId: 1,
  registerSha256: "a".repeat(64),
  chainLedger: 100,
  chainBehind: false,
  warnings: [],
  status: "clean",
  summary: {
    chainSupply: "1000",
    registerTotal: "1000",
    supplyDifference: "0",
    unmappedUnits: "0",
    grossDifference: "0",
    chainHolders: 3,
    registerHolders: 3,
    lines: 3,
    matchedLines: 3,
    breakCount: 0,
  },
  lines: [],
  movement: null,
  breaks: [],
  openBreaks: 0,
});

const register: RegisterFile = {
  id: 1,
  asOf: "2026-03-01T00:00:00.000Z",
  source: "register.csv",
  sha256: "a".repeat(64),
  positions: 3,
  issues: [],
  importedBy: null,
  importedAt: "2026-03-01T00:00:05.000Z",
};

const row = (ref: string, over: Partial<JournalRow> = {}): JournalRow => ({
  ref,
  date: "2026-02-01T10:00:00.000Z",
  type: "issue",
  from: null,
  to: `G${"A".repeat(55)}`,
  units: "1500",
  txHash: null,
  status: "unmatched",
  ...over,
});

let mock: MockApi;
let journal: JournalRow[];
let runs: RunSummary[];
let imported: { rows: JournalRow[]; replaced: number };

beforeEach(() => {
  journal = [row("J-2", { type: "transfer", txHash: "ab".repeat(32), status: "matched" }), row("J/1")];
  runs = [run(6)];
  mock = mockApi({
    "GET /assets/ast_1/reconciliations": () => runs,
    "GET /assets/ast_1/registers": () => [register],
    "GET /reconciliations/6": () => run(6),
    "GET /reconciliations/7": () => run(7),
    "POST /assets/ast_1/reconciliations": () => {
      runs = [run(7), run(6)];
      journal = journal.map((e) => ({ ...e, status: "matched" }));
      return run(7);
    },
    "GET /assets/ast_1/journal": () => ({ total: journal.length, entries: journal }),
    "POST /assets/ast_1/journal": () => {
      journal = imported.rows;
      return { entries: 3, issues: [], added: 1, replaced: imported.replaced, removed: 0 };
    },
    "DELETE /assets/ast_1/journal": () => {
      const removed = journal.length;
      journal = [];
      return { removed };
    },
    "DELETE /assets/ast_1/journal/J%2F1": () => {
      journal = journal.filter((e) => e.ref !== "J/1");
      return { ok: true };
    },
  });
  imported = { rows: [row("J-3"), ...journal], replaced: 2 };
});

afterEach(() => {
  mock.cleanup();
});

const reads = () => mock.calls.filter((c) => c.method === "GET" && c.path.endsWith("/journal"));
const deletes = () => mock.calls.filter((c) => c.method === "DELETE").map((c) => c.path);
const entryRow = (ref: string) => screen.getByRole("cell", { name: ref }).closest("tr")!;

async function mount(open = true) {
  const user = userEvent.setup();
  render(<Reconciliation asset={asset} onChange={vi.fn<() => void>()} />);
  const show = await screen.findByRole("button", { name: "Show journal entries" });
  if (open) {
    await user.click(show);
    await screen.findByRole("heading", { name: `Journal entries (${journal.length})` });
  }
  return user;
}

async function importJournal(user: ReturnType<typeof userEvent.setup>, rerun: boolean) {
  await user.click(screen.getByRole("button", { name: "Import register" }));
  await user.upload(
    screen.getByLabelText(/^Transaction journal/),
    new File(["ref,date,type,units\n"], "journal.csv", { type: "text/csv" }),
  );
  if (!rerun) await user.click(screen.getByLabelText(/^Re-run reconciliation on the latest register/));
  await user.click(screen.getByRole("button", { name: rerun ? "Import journal and re-run" : "Import journal" }));
}

describe("the journal table", () => {
  it("is read only once opened, and closes again", async () => {
    const user = await mount(false);
    expect(reads()).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Show journal entries" }));
    expect(await screen.findByRole("cell", { name: "J-2" })).toBeInTheDocument();
    expect(reads()).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Hide journal entries" }));
    expect(screen.queryByRole("cell", { name: "J-2" })).not.toBeInTheDocument();
  });

  it("shows each entry's type, units, accounts, transaction and matched status", async () => {
    await mount();
    const first = within(entryRow("J-2"));
    expect(first.getByText("Transfer")).toBeInTheDocument();
    expect(first.getByText("1,500")).toBeInTheDocument();
    expect(first.getByTitle(/^GAAAA/)).toBeInTheDocument();
    expect(first.getByTitle("ab".repeat(32))).toHaveAttribute("href", expect.stringContaining("/tx/"));
    expect(first.getByText("Matched")).toBeInTheDocument();
    expect(within(entryRow("J/1")).getByText("Unmatched")).toBeInTheDocument();
  });

  it("says an entry was not checked when the latest run matched no journal", async () => {
    journal = [row("J-9", { status: null })];
    await mount();
    expect(within(entryRow("J-9")).getByText("Not checked")).toBeInTheDocument();
  });

  it("says so when no journal is loaded", async () => {
    journal = [];
    await mount();
    expect(screen.getByText(/^No journal entries loaded/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete all" })).not.toBeInTheDocument();
  });

  it("is there before the first register is imported", async () => {
    runs = [];
    await mount();
    expect(screen.getByRole("cell", { name: "J-2" })).toBeInTheDocument();
  });
});

describe("importing a journal", () => {
  it("shows the new entries and how many were overwritten, without a reload", async () => {
    const user = await mount();
    await importJournal(user, false);
    expect(await screen.findByRole("cell", { name: "J-3" })).toBeInTheDocument();
    expect(screen.getByText("Last import: 3 entries loaded, 2 overwritten.")).toBeInTheDocument();
  });

  it("keeps the overwritten count and reads the new statuses when the import also re-runs", async () => {
    const user = await mount();
    await importJournal(user, true);
    // The form closes after the re-run; the count must outlive it.
    await waitFor(() => expect(screen.queryByLabelText(/^Transaction journal/)).not.toBeInTheDocument());
    expect(screen.getByText("Last import: 3 entries loaded, 2 overwritten.")).toBeInTheDocument();
    await waitFor(() => expect(within(entryRow("J-3")).getByText("Matched")).toBeInTheDocument());
  });
});

describe("deleting journal entries", () => {
  it("deletes one entry only after a confirmation that warns about re-running", async () => {
    const user = await mount();
    await user.click(screen.getByRole("button", { name: "Delete J/1" }));
    expect(within(entryRow("J/1")).getByText(/Re-run the reconciliation/)).toBeInTheDocument();
    expect(deletes()).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Delete entry" }));
    await waitFor(() => expect(screen.queryByRole("cell", { name: "J/1" })).not.toBeInTheDocument());
    expect(deletes()).toEqual(["/assets/ast_1/journal/J%2F1"]);
    expect(screen.getByRole("heading", { name: "Journal entries (1)" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/Entry J\/1 deleted\. Re-run the reconciliation/);
  });

  it("deletes the whole journal only after the same warning", async () => {
    const user = await mount();
    await user.click(screen.getByRole("button", { name: "Delete all" }));
    expect(screen.getByText(/^Past reconciliations do not change\. Re-run/)).toBeInTheDocument();
    expect(deletes()).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Delete 2 entries" }));
    expect(await screen.findByText(/^No journal entries loaded/)).toBeInTheDocument();
    expect(deletes()).toEqual(["/assets/ast_1/journal"]);
  });

  it("deletes nothing when the reader keeps the entry", async () => {
    const user = await mount();
    await user.click(screen.getByRole("button", { name: "Delete J-2" }));
    await user.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.getByRole("button", { name: "Delete J-2" })).toBeInTheDocument();
    expect(deletes()).toEqual([]);
  });
});

describe("a long journal", () => {
  it("loads further entries from the last one shown", async () => {
    mock.cleanup();
    const all = Array.from({ length: 130 }, (_, i) => row(`J-${i}`));
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input, "http://localhost");
      let body: unknown;
      if (url.pathname.endsWith("/reconciliations")) body = runs;
      else if (url.pathname.endsWith("/registers")) body = [register];
      else if (url.pathname.endsWith("/reconciliations/6")) body = run(6);
      else {
        asked.push(url.search);
        const before = url.searchParams.get("before");
        const start = before ? all.findIndex((e) => e.ref === before) + 1 : 0;
        body = { total: all.length, entries: all.slice(start, start + Number(url.searchParams.get("limit"))) };
      }
      return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    });
    const user = userEvent.setup();
    render(<Reconciliation asset={asset} onChange={vi.fn<() => void>()} />);
    await user.click(await screen.findByRole("button", { name: "Show journal entries" }));
    expect(await screen.findByText("Showing 100 of 130")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("cell", { name: "J-129" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
    expect(asked).toEqual(["?limit=100", "?limit=100&before=J-99"]);
  }, 20_000);
});
