import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { AssetSummary, Break, RegisterFile, Run, RunLine, RunSummary } from "../api";
import { mockApi, type MockApi } from "../test/mockApi";
import { Reconciliation } from "./Reconciliation";

const ADDR = (n: number) => `G${String(n).repeat(55)}`;

const asset = (over: Partial<AssetSummary> = {}): AssetSummary => ({
  id: "a1",
  network: "testnet",
  code: "FUND",
  issuer: ADDR(1),
  name: "Fund units",
  decimals: 7,
  state: "ready",
  startMode: "baseline",
  ignore: [],
  supply: "100",
  holderCount: 4,
  eventCount: 12,
  incomplete: false,
  lastRun: null,
  openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
  ...over,
});

const line = (n: number, over: Partial<RunLine> = {}): RunLine => ({
  address: ADDR(n),
  holderIds: [`H-${n}`],
  chainUnits: "25",
  registerUnits: "25",
  difference: "0",
  chainStatus: "ok",
  registerStatus: "active",
  matched: true,
  ...over,
});

const quantityBreak: Break = {
  scope: "position",
  type: "QUANTITY_MISMATCH",
  severity: "high",
  key: `position:${ADDR(4)}`,
  fingerprint: "fp-1",
  message: "The register and the chain disagree on this holder.",
  address: ADDR(4),
  holderIds: ["H-4"],
  chainUnits: "25",
  registerUnits: "30",
  difference: "-5",
  noteScope: "reconciliation",
  status: "open",
  note: null,
  noteAuthor: null,
  noteAt: null,
  noteStale: false,
};

/** One position out of four is off by five units, so the chain holds 100 and the register 105. */
const brokenRun = (over: Partial<Run> = {}): Run => ({
  id: 7,
  asOf: "2026-03-31T17:00:00.000Z",
  createdAt: "2026-04-01T09:30:00.000Z",
  registerId: 3,
  registerSha256: "ab".repeat(32),
  chainLedger: 5120,
  chainBehind: false,
  warnings: [],
  status: "breaks",
  summary: {
    chainSupply: "100",
    registerTotal: "105",
    supplyDifference: "-5",
    unmappedUnits: "0",
    grossDifference: "5",
    chainHolders: 4,
    registerHolders: 4,
    lines: 4,
    matchedLines: 3,
    breakCount: 1,
  },
  lines: [
    line(1),
    line(2),
    line(3),
    line(4, { chainUnits: "25", registerUnits: "30", difference: "-5", matched: false, chainStatus: "ok" }),
  ],
  movement: null,
  breaks: [quantityBreak],
  openBreaks: 1,
  ...over,
});

const cleanRun = (): Run =>
  brokenRun({
    id: 8,
    asOf: "2026-04-30T17:00:00.000Z",
    status: "clean",
    openBreaks: 0,
    breaks: [],
    summary: {
      chainSupply: "100",
      registerTotal: "100",
      supplyDifference: "0",
      unmappedUnits: "0",
      grossDifference: "0",
      chainHolders: 4,
      registerHolders: 4,
      lines: 4,
      matchedLines: 4,
      breakCount: 0,
    },
    lines: [line(1), line(2), line(3), line(4)],
  });

const summary = (run: Run): RunSummary => ({
  id: run.id,
  asOf: run.asOf,
  createdAt: run.createdAt,
  status: run.status,
  openBreaks: run.openBreaks,
  summary: run.summary,
});

const registerFile = (over: Partial<RegisterFile> = {}): RegisterFile => ({
  id: 3,
  asOf: "2026-03-31T17:00:00.000Z",
  source: "register-march.csv",
  sha256: "ab".repeat(32),
  positions: 4,
  issues: [],
  importedBy: "Priya Nair <priya@example.com>",
  importedAt: "2026-04-01T09:29:00.000Z",
  ...over,
});

/** The value shown under a Figures label. */
function figure(label: string): HTMLElement {
  const row = screen.getByText(label).parentElement;
  if (!row) throw new Error(`No figure named ${label}`);
  return within(row).getByText((_, el) => el?.tagName === "DD");
}

describe("Reconciliation tab states", () => {
  let mock: MockApi;
  afterEach(() => mock.cleanup());

  const mount = (a: AssetSummary = asset()) => {
    const onChange = () => {};
    return render(<Reconciliation asset={a} onChange={onChange} />);
  };

  describe("while the asset is still indexing", () => {
    it("says the chain is still being read and offers no import", async () => {
      mock = mockApi({
        "GET /assets/a1/reconciliations": [],
        "GET /assets/a1/registers": [],
      });
      mount(asset({ state: "indexing" }));
      expect(await screen.findByText("Still reading the chain")).toBeInTheDocument();
      expect(
        screen.getByText("A register can be reconciled once the asset's holdings are in. This page updates on its own."),
      ).toBeInTheDocument();
      expect(screen.queryByText("No register imported yet")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Import and reconcile" })).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/^Register export/)).not.toBeInTheDocument();
    });

    it("takes priority over runs that already exist", async () => {
      const run = brokenRun();
      mock = mockApi({
        "GET /assets/a1/reconciliations": [summary(run)],
        "GET /assets/a1/registers": [registerFile()],
        "GET /reconciliations/7": run,
      });
      mount(asset({ state: "indexing" }));
      expect(await screen.findByText("Still reading the chain")).toBeInTheDocument();
      expect(screen.queryByText("Units on chain")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Re-run" })).not.toBeInTheDocument();
    });
  });

  describe("before any register has been imported", () => {
    it("shows the empty state with both import forms and no run controls", async () => {
      mock = mockApi({
        "GET /assets/a1/reconciliations": [],
        "GET /assets/a1/registers": [],
      });
      mount();
      expect(await screen.findByText("No register imported yet")).toBeInTheDocument();
      expect(screen.getByText(/Export the register from your transfer-agent system as CSV/)).toBeInTheDocument();
      expect(screen.getByLabelText(/^Register export/)).toBeInTheDocument();
      expect(screen.getByLabelText(/^Register as of/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Import and reconcile" })).toBeInTheDocument();
      expect(screen.getByLabelText(/^Transaction journal \(optional\)/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Import journal" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Re-run" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Import register" })).not.toBeInTheDocument();
      expect(screen.queryByText("Units on chain")).not.toBeInTheDocument();
    });

    it("asks for no single run, because there is none to ask for", async () => {
      mock = mockApi({
        "GET /assets/a1/reconciliations": [],
        "GET /assets/a1/registers": [],
      });
      mount();
      await screen.findByText("No register imported yet");
      expect(mock.calls.map((c) => `${c.method} ${c.path}`).sort()).toEqual([
        "GET /assets/a1/reconciliations",
        "GET /assets/a1/registers",
      ]);
    });
  });

  describe("with a loaded run that has breaks", () => {
    const routes = (run: Run) => ({
      "GET /assets/a1/reconciliations": [summary(run)],
      "GET /assets/a1/registers": [registerFile()],
      [`GET /reconciliations/${run.id}`]: run,
    });

    it("shows the supply figures and the position count", async () => {
      mock = mockApi(routes(brokenRun()));
      mount();
      await screen.findByText("Units on chain");
      expect(figure("Units on chain")).toHaveTextContent("100");
      expect(figure("Units on register")).toHaveTextContent("105");
      expect(figure("Supply difference")).toHaveTextContent("-5");
      expect(figure("Positions matched")).toHaveTextContent("3 of 4");
      expect(figure("Result")).toHaveTextContent("Breaks");
    });

    it("writes the supply difference with its sign, and colours the number itself", async () => {
      mock = mockApi(routes(brokenRun()));
      mount();
      await screen.findByText("Units on chain");
      const number = figure("Supply difference").querySelector(".num");
      expect(number).toHaveTextContent("-5");
      expect(number).toHaveClass("text-bad");
      expect(figure("Units on chain").querySelector(".num")).not.toHaveClass("text-bad");
    });

    it("writes a surplus on chain with a plus sign", async () => {
      const run = brokenRun();
      run.summary = { ...run.summary, chainSupply: "110", registerTotal: "105", supplyDifference: "5" };
      mock = mockApi(routes(run));
      mount();
      await screen.findByText("Units on chain");
      expect(figure("Supply difference")).toHaveTextContent("+5");
      expect(figure("Supply difference")).toHaveClass("text-bad");
    });

    it("marks the supply difference and the open breaks as bad", async () => {
      mock = mockApi(routes(brokenRun()));
      mount();
      await screen.findByText("Units on chain");
      expect(figure("Supply difference")).toHaveClass("text-bad");
      expect(figure("Open breaks")).toHaveClass("text-bad");
      expect(figure("Open breaks")).toHaveTextContent("1");
      expect(figure("Units on chain")).not.toHaveClass("text-bad");
      expect(figure("Units on register")).not.toHaveClass("text-bad");
    });

    it("lists the break and only the unmatched position by default", async () => {
      mock = mockApi(routes(brokenRun()));
      mount();
      await screen.findByText("Units on chain");
      expect(screen.getByText("Quantity mismatch")).toBeInTheDocument();
      const positions = screen.getByRole("heading", { name: "Positions" }).closest("section")!;
      expect(within(positions).getByText("H-4")).toBeInTheDocument();
      expect(within(positions).queryByText("H-1")).not.toBeInTheDocument();
      expect(within(positions).getByLabelText("Only unmatched")).toBeChecked();
    });

    it("ages a break to the as-of time of the run on screen, not to today", async () => {
      mock = mockApi(routes(brokenRun({ breaks: [{ ...quantityBreak, firstSeen: "2026-03-27T17:00:00.000Z" }] })));
      mount();
      expect(await screen.findByText("2026-03-27")).toBeInTheDocument();
      expect(screen.getByText("4d")).toBeInTheDocument();
    });

    it("shows every position once 'Only unmatched' is switched off", async () => {
      mock = mockApi(routes(brokenRun()));
      mount();
      await screen.findByText("Units on chain");
      await userEvent.click(screen.getByLabelText("Only unmatched"));
      const positions = screen.getByRole("heading", { name: "Positions" }).closest("section")!;
      for (const holder of ["H-1", "H-2", "H-3", "H-4"]) {
        expect(within(positions).getByText(holder)).toBeInTheDocument();
      }
    });

    it("says there is no journal when the run carries no movement", async () => {
      mock = mockApi(routes(brokenRun({ movement: null })));
      mount();
      await screen.findByText("Units on chain");
      expect(screen.getByText("Chain ledger 5120, no journal loaded")).toBeInTheDocument();
      expect(screen.queryByText(/journal entries matched/)).not.toBeInTheDocument();
    });

    it("counts matched journal entries once a journal was matched", async () => {
      mock = mockApi(
        routes(brokenRun({ movement: { from: null, to: "2026-03-31T17:00:00.000Z", events: 5, entries: 3, matched: 2 } })),
      );
      mount();
      await screen.findByText("Units on chain");
      expect(screen.getByText("Chain ledger 5120, 2 of 3 journal entries matched")).toBeInTheDocument();
      expect(screen.queryByText(/no journal loaded/)).not.toBeInTheDocument();
    });

    it("renders each warning as a notice above the figures", async () => {
      mock = mockApi(
        routes(
          brokenRun({
            warnings: ["The chain is 3 ledgers behind the as-of time.", "2 holders were ignored."],
          }),
        ),
      );
      mount();
      const first = await screen.findByText("The chain is 3 ledgers behind the as-of time.");
      const second = screen.getByText("2 holders were ignored.");
      expect(first).toHaveClass("text-warn");
      expect(second).toHaveClass("text-warn");
      const figures = screen.getByText("Units on chain");
      expect(first.compareDocumentPosition(figures) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("renders no notice when the run has no warnings", async () => {
      mock = mockApi(routes(brokenRun({ warnings: [] })));
      const { container } = mount();
      await screen.findByText("Units on chain");
      expect(container.querySelector(".text-warn")).toBeNull();
    });

    it("lists the rows the register file turned away", async () => {
      const run = brokenRun();
      mock = mockApi({
        ...routes(run),
        "GET /assets/a1/registers": [registerFile({ issues: [{ line: 9, message: "units is not a number" }] })],
      });
      mount();
      await screen.findByText("Units on chain");
      expect(screen.getByText("1 row of the register not loaded")).toBeInTheDocument();
      expect(screen.getByText("units is not a number")).toBeInTheDocument();
    });

    it("prints the register file's checksum under the positions", async () => {
      mock = mockApi(routes(brokenRun()));
      mount();
      await screen.findByText("Units on chain");
      expect(screen.getByText(`Register file sha256 ${"ab".repeat(32)}`)).toBeInTheDocument();
    });

    it("labels each run in the picker with its date and its open breaks", async () => {
      const broken = brokenRun();
      const clean = cleanRun();
      mock = mockApi({
        "GET /assets/a1/reconciliations": [summary(clean), summary(broken)],
        "GET /assets/a1/registers": [registerFile()],
        "GET /reconciliations/8": clean,
        "GET /reconciliations/7": broken,
      });
      mount();
      await screen.findByText("Units on chain");
      const options = within(screen.getByRole("combobox")).getAllByRole("option");
      expect(options.map((o) => o.textContent)).toEqual([
        "2026-04-30 17:00:00 UTC · clean",
        "2026-03-31 17:00:00 UTC · 1 open",
      ]);
    });

    it("opens the newest run, the first in the list, and asks for no other", async () => {
      const broken = brokenRun();
      const clean = cleanRun();
      mock = mockApi({
        "GET /assets/a1/reconciliations": [summary(clean), summary(broken)],
        "GET /assets/a1/registers": [registerFile()],
        "GET /reconciliations/8": clean,
        "GET /reconciliations/7": broken,
      });
      mount();
      await screen.findByText("Units on chain");
      expect(figure("Result")).toHaveTextContent("Clean");
      expect(screen.getByRole("combobox")).toHaveValue("8");
      expect(mock.calls.map((c) => c.path)).toContain("/reconciliations/8");
      expect(mock.calls.map((c) => c.path)).not.toContain("/reconciliations/7");
    });

    it("shows only the rows turned away by the register file this run used", async () => {
      const run = brokenRun({ registerId: 3 });
      mock = mockApi({
        ...routes(run),
        "GET /assets/a1/registers": [
          registerFile({ id: 2, source: "register-feb.csv", issues: [{ line: 4, message: "from the February file" }] }),
          registerFile({ id: 3, issues: [{ line: 9, message: "from the March file" }] }),
        ],
      });
      mount();
      await screen.findByText("Units on chain");
      expect(screen.getByText("from the March file")).toBeInTheDocument();
      expect(screen.queryByText("from the February file")).not.toBeInTheDocument();
      expect(screen.getByText("1 row of the register not loaded")).toBeInTheDocument();
    });
  });

  it("keeps the current run on screen while another one loads, then swaps it in", async () => {
    const broken = brokenRun();
    const clean = cleanRun();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    mock = mockApi({
      "GET /assets/a1/reconciliations": [summary(clean), summary(broken)],
      "GET /assets/a1/registers": [registerFile()],
      "GET /reconciliations/8": clean,
      "GET /reconciliations/7": {
        handler: async () => {
          await gate;
          return broken;
        },
      },
    });
    mount();
    await screen.findByText("Units on chain");
    expect(figure("Result")).toHaveTextContent("Clean");

    await userEvent.selectOptions(screen.getByRole("combobox"), "7");
    expect(mock.calls.map((c) => c.path)).toContain("/reconciliations/7");
    expect(screen.queryByLabelText("Loading")).not.toBeInTheDocument();
    expect(figure("Result")).toHaveTextContent("Clean");

    release();
    await waitFor(() => expect(figure("Result")).toHaveTextContent("Breaks"));
    expect(figure("Supply difference")).toHaveTextContent("-5");
  });

  describe("with a loaded run that agrees with the chain", () => {
    const routes = () => {
      const run = cleanRun();
      return {
        "GET /assets/a1/reconciliations": [summary(run)],
        "GET /assets/a1/registers": [registerFile()],
        "GET /reconciliations/8": run,
      };
    };

    it("shows a zero supply difference without the bad tone, and the books agree", async () => {
      mock = mockApi(routes());
      mount();
      await screen.findByText("Units on chain");
      expect(figure("Supply difference")).toHaveTextContent("0");
      expect(figure("Supply difference")).not.toHaveClass("text-bad");
      expect(figure("Positions matched")).toHaveTextContent("4 of 4");
      expect(figure("Result")).toHaveTextContent("Clean");
      expect(figure("Open breaks")).toHaveClass("text-ok");
      expect(figure("Open breaks")).not.toHaveClass("text-bad");
      expect(screen.getByText("The books agree")).toBeInTheDocument();
      expect(screen.getByText("Every register position matches the chain at 2026-04-30 17:00:00 UTC.")).toBeInTheDocument();
    });

    it("says there are no unmatched positions", async () => {
      mock = mockApi(routes());
      mount();
      await screen.findByText("Units on chain");
      expect(screen.getByText("No unmatched positions.")).toBeInTheDocument();
    });
  });

  describe("when the runs cannot be loaded", () => {
    it("shows an error note and Try again when the list request fails", async () => {
      mock = mockApi({
        "GET /assets/a1/reconciliations": { handler: () => ({ error: "The index is restarting" }), status: 503 },
        "GET /assets/a1/registers": [],
      });
      mount();
      expect(await screen.findByText("The index is restarting")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
      expect(screen.queryByText("No register imported yet")).not.toBeInTheDocument();
    });

    it("loads again when Try again is pressed", async () => {
      let up = false;
      mock = mockApi({
        "GET /assets/a1/reconciliations": {
          handler: () => {
            if (!up) throw new Error("The index is restarting");
            return [];
          },
        },
        "GET /assets/a1/registers": [],
      });
      mount();
      await screen.findByRole("button", { name: "Try again" });
      up = true;
      await userEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findByText("No register imported yet")).toBeInTheDocument();
    });
  });

  it("shows the loading placeholder until the first answer arrives", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    mock = mockApi({
      "GET /assets/a1/reconciliations": {
        handler: async () => {
          await gate;
          return [];
        },
      },
      "GET /assets/a1/registers": [],
    });
    mount();
    expect(screen.getByLabelText("Loading")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("No register imported yet")).not.toBeInTheDocument();
    release();
    await waitFor(() => expect(screen.queryByLabelText("Loading")).not.toBeInTheDocument());
    expect(screen.getByText("No register imported yet")).toBeInTheDocument();
  });
});
