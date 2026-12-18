import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetSummary, RegisterFile, Run, RunSummary } from "../api";
import { mockApi, type MockApi } from "../test/mockApi";
import { Reconciliation } from "./Reconciliation";

const ASSET = "ASSET-ONE";

const asset: AssetSummary = {
  id: ASSET,
  network: "testnet",
  code: "TSTA",
  name: "TSTA token",
  decimals: 7,
  state: "ready",
  startMode: "ledger",
  startLedger: 100,
  syncedLedger: 200,
  syncedAt: "2026-01-01T00:00:00.000Z",
  ignore: [],
  supply: "10000000",
  holderCount: 3,
  eventCount: 12,
  incomplete: false,
  lastRun: null,
  openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
};

function register(id: number, source: string, importedBy: string | null): RegisterFile {
  return {
    id,
    asOf: `2026-0${id - 9}-01T00:00:00.000Z`,
    source,
    sha256: `sha-${id}`,
    positions: 4,
    issues: [],
    importedBy,
    importedAt: "2026-03-05T10:00:00.000Z",
  };
}

function summary(id: number, registerId: number): RunSummary {
  return {
    id,
    asOf: `2026-0${registerId - 9}-01T00:00:00.000Z`,
    createdAt: "2026-03-05T10:00:00.000Z",
    status: "clean",
    openBreaks: 0,
  };
}

function run(id: number, registerId: number): Run {
  return {
    ...summary(id, registerId),
    registerId,
    registerSha256: `sha-${registerId}`,
    chainLedger: 200,
    chainBehind: false,
    warnings: [],
    status: "clean",
    summary: {
      chainSupply: "10000000",
      registerTotal: "10000000",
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
  };
}

// Two registers, each with one run. The list is newest first, as the server sends it.
let registers: RegisterFile[];
let runs: Run[];
let mock: MockApi;
let deleteReply: { status: number; body: unknown };

beforeEach(() => {
  registers = [
    register(10, "register-january.csv", "Ana Lee <ana@example.com>"),
    register(11, "register-february.csv", null),
  ];
  runs = [run(2, 11), run(1, 10)];
  deleteReply = { status: 200, body: { ok: true } };
  mock = mockApi({
    [`GET /assets/${ASSET}/reconciliations`]: () => runs.map((r) => summary(r.id, r.registerId)),
    [`GET /assets/${ASSET}/registers`]: () => registers,
    "GET /reconciliations/1": () => runs.find((r) => r.id === 1),
    "GET /reconciliations/2": () => runs.find((r) => r.id === 2),
    [`DELETE /assets/${ASSET}/registers/10`]: {
      handler: () => {
        if (deleteReply.status === 200) {
          // Removing a register removes the runs made against it.
          registers = registers.filter((f) => f.id !== 10);
          runs = runs.filter((r) => r.registerId !== 10);
        }
        return deleteReply.body;
      },
      get status() {
        return deleteReply.status;
      },
    },
  });
});

afterEach(() => {
  mock.cleanup();
});

const deletes = () => mock.calls.filter((c) => c.method === "DELETE");

async function mount() {
  const onChange = vi.fn();
  render(<Reconciliation asset={asset} onChange={onChange} />);
  await screen.findByRole("combobox", { name: "Reconciliation" });
  return { onChange, row: (source: string) => screen.getByRole("row", { name: new RegExp(source) }) };
}

describe("Reconciliation: deleting an imported register", () => {
  it("asks for confirmation first, and Keep cancels without sending a request", async () => {
    const user = userEvent.setup();
    const { row } = await mount();

    await user.click(within(row("register-january")).getByRole("button", { name: "Delete" }));

    expect(within(row("register-january")).getByRole("button", { name: "Delete with its runs" })).toBeInTheDocument();
    expect(deletes()).toHaveLength(0);

    await user.click(within(row("register-january")).getByRole("button", { name: "Keep" }));

    expect(within(row("register-january")).getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete with its runs" })).toBeNull();
    expect(deletes()).toHaveLength(0);
  });

  it("confirming sends DELETE for that register and tells the page to reload", async () => {
    const user = userEvent.setup();
    const { onChange, row } = await mount();

    await user.click(within(row("register-january")).getByRole("button", { name: "Delete" }));
    await user.click(within(row("register-january")).getByRole("button", { name: "Delete with its runs" }));

    await waitFor(() => expect(deletes()).toHaveLength(1));
    expect(deletes()[0]).toMatchObject({ method: "DELETE", path: `/assets/${ASSET}/registers/10` });
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("row", { name: /register-january/ })).toBeNull());
  });

  it("drops the deleted register's run from the list, selects the next run and never asks for the deleted one", async () => {
    const user = userEvent.setup();
    const { row } = await mount();
    const select = screen.getByRole("combobox", { name: "Reconciliation" });

    // Select the run that belongs to the register about to go.
    await user.selectOptions(select, "1");
    await waitFor(() => expect(select).toHaveValue("1"));
    expect(screen.getAllByRole("option")).toHaveLength(2);

    await user.click(within(row("register-january")).getByRole("button", { name: "Delete" }));
    await user.click(within(row("register-january")).getByRole("button", { name: "Delete with its runs" }));

    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(1));
    await waitFor(() => expect(select).toHaveValue("2"));
    expect(screen.getByRole("option", { name: /2026-02-01 00:00:00 UTC/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /2026-01-01/ })).toBeNull();

    const afterDelete = mock.calls.slice(mock.calls.findIndex((c) => c.method === "DELETE") + 1);
    expect(afterDelete.some((c) => c.path === "/reconciliations/1")).toBe(false);
    expect(afterDelete.some((c) => c.path === "/reconciliations/2")).toBe(true);
  });

  it("shows the server's reason in an alert and keeps the register when the delete fails", async () => {
    const user = userEvent.setup();
    deleteReply = { status: 409, body: { error: "This register is locked by a sign-off." } };
    const { row } = await mount();

    await user.click(within(row("register-january")).getByRole("button", { name: "Delete" }));
    await user.click(within(row("register-january")).getByRole("button", { name: "Delete with its runs" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("This register is locked by a sign-off.");
    expect(deletes()).toHaveLength(1);
    expect(screen.getByRole("row", { name: /register-january/ })).toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });
});

describe("Reconciliation: imported registers table", () => {
  it("shows who imported a file without the email suffix, and nobody when it is unknown", async () => {
    const { row } = await mount();

    const january = row("register-january");
    expect(january).toHaveTextContent("2026-03-05 by Ana Lee");
    expect(january).not.toHaveTextContent("ana@example.com");
    expect(january).not.toHaveTextContent("<");

    const february = row("register-february");
    expect(february).toHaveTextContent("2026-03-05");
    expect(february).not.toHaveTextContent(" by ");
  });
});
