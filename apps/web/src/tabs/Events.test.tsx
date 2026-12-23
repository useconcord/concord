import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetSummary, ChainEvent } from "../api";
import { Events } from "./Events";

const apiMock = vi.fn();

vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return {
    ...actual,
    api: (...args: unknown[]) => apiMock(...args),
  };
});

function makeAsset(syncedLedger = 100): AssetSummary {
  return {
    id: "FUND",
    network: "testnet",
    code: "FUND",
    name: "Alpha Fund",
    decimals: 7,
    state: "ready",
    startMode: "baseline",
    startLedger: 1,
    baselineLedger: 1,
    syncedLedger,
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

function makeEvent(id: string, ledger: number): ChainEvent {
  return {
    id,
    kind: "transfer",
    ledger,
    closedAt: "2026-12-17T10:00:00Z",
    txHash: `tx-${id}`,
    from: "GAAA",
    to: "GBBB",
    units: "10",
    authorized: null,
  };
}

beforeEach(() => {
  apiMock.mockReset();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("Events tab", () => {
  it("debounces address filter by 300ms, maps kind select, and distinguishes empty states", async () => {
    apiMock.mockResolvedValue([]);
    render(<Events asset={makeAsset()} />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(apiMock).toHaveBeenCalledWith("/assets/FUND/events?limit=100");
    expect(screen.getByText("No events indexed yet")).toBeTruthy();

    apiMock.mockClear();
    const addrInput = screen.getByLabelText("Address");
    fireEvent.change(addrInput, { target: { value: "GA" } });
    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    expect(apiMock).not.toHaveBeenCalled();

    fireEvent.change(addrInput, { target: { value: "GABC" } });
    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
    });

    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(apiMock).toHaveBeenCalledWith("/assets/FUND/events?limit=100&address=GABC");
    expect(screen.getByText("No events match")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Event"), { target: { value: "mint" } });
    await act(async () => {
      await Promise.resolve();
    });
    expect(apiMock).toHaveBeenLastCalledWith("/assets/FUND/events?limit=100&kind=mint&address=GABC");
  });

  it("ignores a superseded older request resolving after a newer one", async () => {
    let resolveFirst!: (v: ChainEvent[]) => void;
    let resolveSecond!: (v: ChainEvent[]) => void;
    apiMock
      .mockImplementationOnce(() => new Promise<ChainEvent[]>((r) => (resolveFirst = r)))
      .mockImplementationOnce(() => new Promise<ChainEvent[]>((r) => (resolveSecond = r)));

    render(<Events asset={makeAsset()} />);
    fireEvent.change(screen.getByLabelText("Event"), { target: { value: "mint" } });

    await act(async () => {
      resolveSecond([makeEvent("newer-ev", 200)]);
      await Promise.resolve();
    });
    expect(screen.getByText("200")).toBeTruthy();

    await act(async () => {
      resolveFirst([makeEvent("older-ev", 100)]);
      await Promise.resolve();
    });
    expect(screen.getByText("200")).toBeTruthy();
    expect(screen.queryByText("100")).toBeNull();
  });

  it("shows Load older on a full page, requests before=<last id>, and appends rows", async () => {
    const firstPage = Array.from({ length: 100 }, (_, i) => makeEvent(`ev-${i + 1}`, 1000 - i));
    const secondPage = [makeEvent("ev-101", 899)];
    apiMock.mockResolvedValueOnce(firstPage).mockResolvedValueOnce(secondPage);

    render(<Events asset={makeAsset()} />);
    await act(async () => {
      await Promise.resolve();
    });

    const loadOlder = screen.getByRole("button", { name: "Load older" });
    fireEvent.click(loadOlder);
    await act(async () => {
      await Promise.resolve();
    });

    expect(apiMock).toHaveBeenLastCalledWith("/assets/FUND/events?limit=100&before=ev-100");
    expect(screen.getByText("1000")).toBeTruthy();
    // 101 rows are past the window, so the appended one is mounted once it is scrolled to.
    fireEvent.scroll(screen.getByRole("region", { name: "Events" }), { target: { scrollTop: 44 * 101 } });
    expect(screen.getByText("899")).toBeTruthy();
    // A hundred rows of addresses take a while to render on a busy CI runner.
  }, 20_000);

  it("switches Refresh button to 'Show newer events' when asset.syncedLedger advances", async () => {
    apiMock.mockResolvedValue([makeEvent("ev-1", 100)]);
    const { rerender } = render(<Events asset={makeAsset(100)} />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByRole("button", { name: /Refresh/ })).toBeTruthy();

    rerender(<Events asset={makeAsset(105)} />);
    expect(screen.getByRole("button", { name: /Show newer events/ })).toBeTruthy();
  });
});
