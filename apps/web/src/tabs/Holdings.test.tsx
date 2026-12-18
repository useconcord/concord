import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetSummary, Holdings as HoldingsData } from "../api";
import { Holdings } from "./Holdings";

// The as-of field takes local time; fixing the zone makes the converted query the same anywhere.
beforeAll(() => {
  vi.stubEnv("TZ", "UTC");
});
afterAll(() => {
  vi.unstubAllEnvs();
});

const HOLDER_A = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const HOLDER_B = "GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

function asset(overrides: Partial<AssetSummary> = {}): AssetSummary {
  return {
    id: "CASSET",
    network: "testnet",
    code: "FUND",
    name: "Fund units",
    decimals: 7,
    state: "ready",
    startMode: "baseline",
    syncedLedger: 100,
    syncedAt: "2026-10-06T21:00:00.000Z",
    ignore: [],
    supply: "100",
    holderCount: 1,
    eventCount: 3,
    incomplete: false,
    lastRun: null,
    openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
    ...overrides,
  };
}

function holdings(overrides: Partial<HoldingsData> = {}): HoldingsData {
  return {
    asOf: "2026-10-06T21:00:00.000Z",
    ledger: 100,
    supply: "100",
    holderCount: 1,
    incomplete: [],
    holders: [{ address: HOLDER_A, units: "100", share: 100, status: "authorized", ignored: false }],
    ...overrides,
  };
}

describe("Holdings tab", () => {
  let answer: HoldingsData;
  const paths: string[] = [];

  beforeEach(() => {
    answer = holdings();
    paths.length = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        paths.push(String(url));
        return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks for the latest holdings, with no query, on first load", async () => {
    render(<Holdings asset={asset()} />);

    await screen.findByText("Units outstanding");
    expect(paths).toEqual(["/api/assets/CASSET/holdings"]);
  });

  it("converts a local as-of time to UTC and URL-encodes it", async () => {
    expect(new Date("2026-10-06T21:00").toISOString()).toBe("2026-10-06T21:00:00.000Z"); // TZ is UTC here
    render(<Holdings asset={asset()} />);
    await screen.findByText("Units outstanding");

    fireEvent.change(screen.getByLabelText(/As of/), { target: { value: "2026-10-06T21:00" } });

    await waitFor(() => expect(paths).toContain("/api/assets/CASSET/holdings?asOf=2026-10-06T21%3A00%3A00.000Z"));
  });

  it("pluralises the incomplete-history notice", async () => {
    answer = holdings({ incomplete: [HOLDER_A] });
    const one = render(<Holdings asset={asset()} />);
    expect(await screen.findByText(/1 holder has a negative derived balance/)).toBeInTheDocument();
    one.unmount();

    answer = holdings({ incomplete: [HOLDER_A, HOLDER_B] });
    render(<Holdings asset={asset()} />);
    expect(await screen.findByText(/2 holders have a negative derived balance/)).toBeInTheDocument();
  });

  it("shows the indexing empty state while the asset is still indexing", async () => {
    answer = holdings({ holders: [], holderCount: 0, supply: "0" });
    render(<Holdings asset={asset({ state: "indexing" })} />);

    expect(await screen.findByText("No holders at this time")).toBeInTheDocument();
    expect(screen.getByText(/once the asset's opening balances have been read/)).toBeInTheDocument();
  });

  it("shows the no-balances empty state for a ready asset", async () => {
    answer = holdings({ holders: [], holderCount: 0, supply: "0" });
    render(<Holdings asset={asset()} />);

    expect(await screen.findByText("No balances existed for this asset at the chosen instant.")).toBeInTheDocument();
  });

  it("renders the share to two places, Not seen for no status, and Off register for ignored holders", async () => {
    answer = holdings({
      holderCount: 2,
      holders: [
        { address: HOLDER_A, units: "12.34", share: 12.34, status: null, ignored: false },
        { address: HOLDER_B, units: "87.66", share: 87.66, status: "authorized", ignored: true },
      ],
    });
    render(<Holdings asset={asset()} />);

    expect(await screen.findByText("12.34%")).toBeInTheDocument();
    expect(within(screen.getByRole("table")).getByText("Not seen")).toBeInTheDocument();
    expect(within(screen.getByRole("table")).getAllByText("Off register")).toHaveLength(1);
  });
});
