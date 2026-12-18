import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetSummary, Controls as ControlsData } from "../api";
import { Controls } from "./Controls";

const apiMock = vi.fn();

vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return {
    ...actual,
    // The instructions list loads alongside the controls report; answer it apart from the queued replies.
    api: (path: string, options?: unknown) =>
      path.endsWith("/instructions") && !options
        ? Promise.resolve([])
        : options
          ? apiMock(path, options)
          : apiMock(path),
  };
});

vi.mock("../session", () => ({
  useMe: () => ({
    user: { id: "u1", name: "Ann", email: "ann@alpha.test", hasPassword: true, hasGoogle: false },
    org: { id: "o1", name: "Alpha" },
    role: "owner",
    orgs: [{ id: "o1", name: "Alpha", role: "owner" }],
  }),
}));

const ASSET: AssetSummary = {
  id: "FUND",
  network: "testnet",
  code: "FUND",
  name: "Alpha Fund",
  decimals: 7,
  state: "ready",
  startMode: "baseline",
  startLedger: 1,
  baselineLedger: 1,
  syncedLedger: 100,
  syncedAt: "2026-12-17T10:00:00Z",
  ignore: [],
  supply: "1000",
  holderCount: 5,
  eventCount: 10,
  incomplete: false,
  lastRun: null,
  openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
};

function makeControls(overrides: Partial<ControlsData> = {}): ControlsData {
  return {
    asOf: "2026-12-17T10:00:00Z",
    summary: { controls: 3, instructed: 1, uninstructed: 2, unexecuted: 1, pending: 1 },
    records: [
      {
        eventId: "e1",
        type: "freeze",
        account: "GAAA",
        units: null,
        ledger: 50,
        closedAt: "2026-12-17T09:00:00Z",
        txHash: "tx1",
        instruction: {
          ref: "INST-001",
          type: "freeze",
          account: "GAAA",
          issuedAt: "2026-12-17T08:00:00Z",
          approvedBy: "Compliance",
          units: null,
          reason: null,
        },
      },
      {
        eventId: "e2",
        type: "clawback",
        account: "GBBB",
        units: "50",
        ledger: 51,
        closedAt: "2026-12-17T09:30:00Z",
        txHash: "tx2",
        instruction: null,
      },
    ],
    pending: [
      {
        ref: "INST-PEND-1",
        type: "authorize",
        account: "GCCC",
        issuedAt: "2026-12-17T09:45:00Z",
        approvedBy: "Ops",
        units: null,
        reason: null,
      },
    ],
    breaks: [
      {
        scope: "control",
        type: "UNINSTRUCTED_CONTROL",
        severity: "high",
        key: "ctrl:e2",
        fingerprint: "fp-ctrl",
        message: "No instruction matched this clawback.",
        noteScope: "control",
        status: "open",
        note: null,
        noteAuthor: null,
        noteAt: null,
        noteStale: false,
      },
    ],
    openBreaks: 1,
    ...overrides,
  };
}

beforeEach(() => apiMock.mockReset());
afterEach(() => cleanup());

describe("Controls tab", () => {
  it("renders summary figures, Exceptions section, None vs ref in records, and pending table", async () => {
    apiMock.mockResolvedValueOnce(makeControls());
    render(<Controls asset={ASSET} onChange={() => {}} />);

    expect(await screen.findByRole("heading", { name: "Exceptions" })).toBeTruthy();
    expect(screen.getByText("INST-001")).toBeTruthy();
    expect(screen.getByText("None")).toBeTruthy();
    expect(screen.getByText("INST-PEND-1")).toBeTruthy();
  });

  it("hides pending table when pending is empty", async () => {
    apiMock.mockResolvedValueOnce(makeControls({ pending: [] }));
    render(<Controls asset={ASSET} onChange={() => {}} />);

    await screen.findByRole("heading", { name: "Exceptions" });
    expect(screen.queryByText("INST-PEND-1")).toBeNull();
    expect(screen.queryByRole("heading", { name: /Pending/i })).toBeNull();
  });

  it("uploads instruction CSV, shows plural/singular loaded message, lists rejected rows, and reloads", async () => {
    apiMock
      .mockResolvedValueOnce(makeControls({ pending: [], breaks: [], openBreaks: 0 })) // initial load
      .mockResolvedValueOnce({
        instructions: 3,
        issues: [{ row: 4, field: "type", message: "unknown control type" }],
      }) // POST /instructions (3)
      .mockResolvedValueOnce(makeControls({ pending: [], breaks: [], openBreaks: 0 })) // reload
      .mockResolvedValueOnce({ instructions: 1, issues: [] }) // POST /instructions (1)
      .mockResolvedValueOnce(makeControls({ pending: [], breaks: [], openBreaks: 0 })); // reload

    const onChange = vi.fn();
    render(<Controls asset={ASSET} onChange={onChange} />);
    await screen.findByRole("button", { name: "Import instructions" });

    const input = screen.getByLabelText(/Instruction file/) as HTMLInputElement;
    const csvFile = new File(["ref,type,account,issued_at\nI1,freeze,GAAA,2026-12-17T00:00:00Z\n"], "inst.csv", {
      type: "text/csv",
    });
    Object.defineProperty(csvFile, "text", {
      value: () => Promise.resolve("ref,type,account,issued_at\nI1,freeze,GAAA,2026-12-17T00:00:00Z\n"),
    });
    fireEvent.change(input, { target: { files: [csvFile] } });
    fireEvent.click(screen.getByRole("button", { name: "Import instructions" }));

    expect(await screen.findByText("3 instructions loaded.")).toBeTruthy();
    expect(screen.getByText(/unknown control type/)).toBeTruthy();
    expect(apiMock).toHaveBeenCalledWith("/assets/FUND/instructions", {
      body: { csv: "ref,type,account,issued_at\nI1,freeze,GAAA,2026-12-17T00:00:00Z\n" },
    });
    expect(onChange).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Import instructions" }));
    expect(await screen.findByText("1 instruction loaded.")).toBeTruthy();
  });

  it("shows Try again when initial load fails", async () => {
    apiMock.mockRejectedValueOnce(new Error("Backend unavailable"));
    render(<Controls asset={ASSET} onChange={() => {}} />);

    expect(await screen.findByText(/Backend unavailable/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
