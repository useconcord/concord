import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { AssetSummary } from "./api";
import { Overview } from "./Overview";

function makeAsset(overrides: Partial<AssetSummary> & { id: string; code: string; name: string }): AssetSummary {
  return {
    network: "testnet",
    decimals: 7,
    state: "ready",
    startMode: "baseline",
    supply: "1000",
    holderCount: 10,
    eventCount: 0,
    incomplete: false,
    startLedger: 1,
    syncedLedger: 100,
    syncedAt: "2026-12-17T10:00:00Z",
    ignore: [],
    lastRun: null,
    openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
    ...overrides,
  };
}

const FIVE_ASSETS: AssetSummary[] = [
  makeAsset({ id: "a1", code: "ALPHA", name: "Alpha Fund", supply: "500", syncedAt: "2026-12-17T08:00:00Z", openBreaks: { reconciliation: 0, controls: 0, actions: 0 } }),
  makeAsset({ id: "a2", code: "BETA", name: "Beta Treasury", supply: "2000", syncedAt: "2026-12-17T12:00:00Z", openBreaks: { reconciliation: 3, controls: 1, actions: 0 } }),
  makeAsset({ id: "a3", code: "GAMMA", name: "Gamma Credit", supply: "100", syncedAt: "2026-12-17T09:00:00Z", syncError: "RPC timeout", openBreaks: { reconciliation: 0, controls: 0, actions: 0 } }),
  makeAsset({ id: "a4", code: "DELTA", name: "Delta Note", supply: "5000", syncedAt: "2026-12-17T11:00:00Z", openBreaks: { reconciliation: 1, controls: 0, actions: 0 } }),
  makeAsset({ id: "a5", code: "EPS", name: "Epsilon Equity", supply: "750", state: "indexing", syncedAt: undefined, openBreaks: { reconciliation: 0, controls: 0, actions: 0 } }),
];

afterEach(() => cleanup());

describe("Overview sort and search", () => {
  it("filters by name/code, filters by needs attention, sorts with aria-sort, and preserves filter state across refresh", () => {
    const { rerender } = render(<Overview assets={FIVE_ASSETS} network="testnet" onChange={() => {}} />);

    // Sort by Open breaks descending: BETA (4), DELTA (1), then rest (0)
    const breaksBtn = screen.getByRole("button", { name: /Open breaks/ });
    fireEvent.click(breaksBtn);
    expect(breaksBtn.closest("th")?.getAttribute("aria-sort")).toBe("descending");

    const rowsAfterSort = screen.getAllByRole("row").slice(1);
    expect(rowsAfterSort[0]!.textContent).toContain("Beta Treasury");
    expect(rowsAfterSort[1]!.textContent).toContain("Delta Note");

    // Toggle "Needs attention" -> BETA (4 breaks), GAMMA (failing), DELTA (1 break)
    fireEvent.click(screen.getByLabelText("Needs attention"));
    expect(screen.getByText("3 of 5 assets")).toBeTruthy();

    // Filter by code/name "gamma" -> only GAMMA
    fireEvent.change(screen.getByLabelText("Filter watched assets"), { target: { value: "gamma" } });
    expect(screen.getByText("1 of 5 assets")).toBeTruthy();
    expect(screen.getByText("Gamma Credit")).toBeTruthy();

    // Simulate 30s refresh with new array reference -> filter state survives
    rerender(<Overview assets={[...FIVE_ASSETS]} network="testnet" onChange={() => {}} />);
    expect(screen.getByText("1 of 5 assets")).toBeTruthy();
    expect(screen.getByText("Gamma Credit")).toBeTruthy();
  });
});
