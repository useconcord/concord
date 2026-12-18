import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, AssetSummary } from "../api";
import { localToIso } from "../ui";
import { Actions } from "./Actions";

const apiMock = vi.fn();

vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return {
    ...actual,
    api: (...args: unknown[]) => apiMock(...args),
  };
});

function makeAsset(id: string, code: string): AssetSummary {
  return {
    id,
    network: "testnet",
    code,
    name: `${code} Token`,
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
}

const FUND = makeAsset("FUND", "FUND");
const USDC = makeAsset("USDC", "USDC");

function makeAction(id: number, type: Action["type"], label: string): Action {
  return {
    id,
    type,
    label,
    recordTime: "2026-12-17T10:00:00Z",
    params: {},
    state: "clean",
    reconciledAt: "2026-12-17T10:01:00Z",
    snapshot: null,
    result: null,
    openBreaks: 0,
  };
}

beforeEach(() => {
  apiMock.mockReset();
});

afterEach(() => cleanup());

describe("NewAction form", () => {
  it("lists same-network pay assets and submits exact dividend body with trimmed rate and localToIso recordTime", async () => {
    const created = makeAction(42, "dividend", "Dividend #42");
    apiMock
      .mockResolvedValueOnce([]) // initial GET /assets/FUND/actions
      .mockResolvedValueOnce(created) // POST /assets/FUND/actions
      .mockResolvedValueOnce([created]); // reload GET /assets/FUND/actions

    const onChange = vi.fn();
    render(<Actions asset={FUND} assets={[FUND, USDC]} onChange={onChange} />);

    fireEvent.click(await screen.findByRole("button", { name: "New action" }));

    const paySelect = screen.getByLabelText(/Paid in/) as HTMLSelectElement;
    expect(Array.from(paySelect.options).map((o) => o.value)).toEqual(["FUND", "USDC"]);
    expect(paySelect.value).toBe("FUND");

    const recordLocal = "2026-12-17T10:00";
    fireEvent.change(screen.getByLabelText(/Record time/), { target: { value: recordLocal } });
    fireEvent.change(screen.getByLabelText(/Rate per unit/), { target: { value: "  0.05  " } });
    fireEvent.click(screen.getByRole("button", { name: "Snapshot and reconcile" }));

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith("/assets/FUND/actions", {
        method: "POST",
        body: {
          type: "dividend",
          recordTime: localToIso(recordLocal),
          ratePerUnit: "0.05",
          payAsset: "FUND",
        },
      }),
    );
    expect(await screen.findByRole("heading", { name: "Dividend #42" })).toBeTruthy();
    expect(onChange).toHaveBeenCalled();
  });

  it("defaults split to 2:1 and posts exact split body with no dividend fields", async () => {
    const created = makeAction(43, "split", "Split #43");
    apiMock.mockResolvedValueOnce([]).mockResolvedValueOnce(created).mockResolvedValueOnce([created]);

    render(<Actions asset={FUND} assets={[FUND, USDC]} onChange={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "New action" }));

    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "split" } });
    expect((screen.getByLabelText(/New units/) as HTMLInputElement).value).toBe("2");
    expect((screen.getByLabelText(/Old units/) as HTMLInputElement).value).toBe("1");

    const recordLocal = "2026-12-17T11:30";
    fireEvent.change(screen.getByLabelText(/Record time/), { target: { value: recordLocal } });
    fireEvent.click(screen.getByRole("button", { name: "Snapshot and reconcile" }));

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith("/assets/FUND/actions", {
        method: "POST",
        body: {
          type: "split",
          recordTime: localToIso(recordLocal),
          num: "2",
          den: "1",
        },
      }),
    );
  });

  it("defaults redemption to 1:1 and posts exact redemption body", async () => {
    const created = makeAction(44, "redemption", "Q4 Redemption");
    apiMock.mockResolvedValueOnce([]).mockResolvedValueOnce(created).mockResolvedValueOnce([created]);

    render(<Actions asset={FUND} assets={[FUND, USDC]} onChange={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "New action" }));

    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "redemption" } });
    expect((screen.getByLabelText(/Units redeemed/) as HTMLInputElement).value).toBe("1");
    expect((screen.getByLabelText(/Out of/) as HTMLInputElement).value).toBe("1");

    const recordLocal = "2026-12-17T14:00";
    fireEvent.change(screen.getByLabelText(/Record time/), { target: { value: recordLocal } });
    fireEvent.change(screen.getByLabelText(/Label/), { target: { value: " Q4 Redemption " } });
    fireEvent.click(screen.getByRole("button", { name: "Snapshot and reconcile" }));

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith("/assets/FUND/actions", {
        method: "POST",
        body: {
          type: "redemption",
          recordTime: localToIso(recordLocal),
          label: "Q4 Redemption",
          num: "1",
          den: "1",
        },
      }),
    );
  });
});
