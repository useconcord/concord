import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetSummary, Me } from "./api";
import { AssetHeader } from "./App";
import { parseRoute } from "./route";
import { APP_TITLE, buildDocumentTitle, routeDocumentTitle, useDocumentTitle } from "./title";
import { Badge } from "./ui";

const me: Me = {
  user: { id: "u1", email: "owner@example.com", name: "Owner", hasPassword: true, hasGoogle: false },
  org: { id: "org-one", name: "Test workspace" },
  role: "owner",
  orgs: [{ id: "org-one", name: "Test workspace", role: "owner" }],
};

// The settings panel the toggle opens reads the signed-in member; nothing else here needs a session.
vi.mock("./session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./session")>()),
  useMe: () => me,
}));

describe("dashboard test harness", () => {
  it("renders a Badge with accessible text", () => {
    render(<Badge tone="ok">Reconciled</Badge>);
    expect(screen.getByText("Reconciled")).toBeInTheDocument();
  });
});

function asset(overrides: Partial<AssetSummary> = {}): AssetSummary {
  return {
    id: "CASSET",
    network: "mainnet",
    code: "FUND",
    name: "Fund units",
    decimals: 7,
    state: "ready",
    startMode: "baseline",
    syncedLedger: 1234,
    syncedAt: "2026-12-01T10:00:00.000Z",
    ignore: [],
    supply: "1000",
    holderCount: 3,
    eventCount: 10,
    incomplete: false,
    lastRun: null,
    openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
    ...overrides,
  };
}

describe("AssetHeader states", () => {
  const requests: { path: string; method: string }[] = [];

  beforeEach(() => {
    requests.length = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      requests.push({ path: String(url), method: init?.method ?? "GET" });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("indexing with opening balances: says it is reading Horizon", () => {
    render(<AssetHeader asset={asset({ state: "indexing", startMode: "baseline" })} onChange={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("Reading opening balances from Horizon");
    expect(screen.getByText("Not indexed yet")).toBeInTheDocument();
  });

  it("indexing with a sync error: shows the error and that Concord keeps trying", () => {
    render(
      <AssetHeader
        asset={asset({ state: "indexing", syncError: "The RPC timed out." })}
        onChange={() => {}}
      />,
    );
    expect(screen.getByText(/Indexing has not started: The RPC timed out\. Concord keeps trying\./)).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("button", { name: /Rebuild history/ })).toBeNull();
  });

  it("ready with a sync error naming a rebuild: shows the error and a Rebuild button that posts /rebuild", async () => {
    const onChange = vi.fn();
    render(
      <AssetHeader
        asset={asset({
          syncError: "Indexing was paused for longer than the network keeps events. Rebuild this asset.",
        })}
        onChange={onChange}
      />,
    );
    expect(screen.getByText(/Indexing is failing, so the figures below stop at 2026-12-01 10:00:00 UTC\./)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Rebuild history/ }));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(requests).toEqual([{ path: "/api/assets/CASSET/rebuild", method: "POST" }]);
  });

  it("ready in window mode: says holdings count only movements since about the history start", () => {
    render(
      <AssetHeader
        asset={asset({ startMode: "window", historyFrom: "2026-11-10T08:30:00.000Z" })}
        onChange={() => {}}
      />,
    );
    expect(screen.getByText(/No opening balances are available for a contract token/)).toHaveTextContent(
      "about 2026-11-10 08:30:00 UTC",
    );
  });

  it("ready and incomplete: shows the negative-balance notice", () => {
    render(<AssetHeader asset={asset({ incomplete: true })} onChange={() => {}} />);
    expect(screen.getByText(/Some holders come out with a negative balance/)).toBeInTheDocument();
  });

  it("Sync posts /sync and then calls onChange", async () => {
    const onChange = vi.fn();
    render(<AssetHeader asset={asset()} onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: /^Sync$/ }));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(requests).toEqual([{ path: "/api/assets/CASSET/sync", method: "POST" }]);
  });

  it("the Settings toggle sets aria-expanded", () => {
    render(<AssetHeader asset={asset()} onChange={() => {}} />);
    const toggle = screen.getByRole("button", { name: /Settings/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
});

describe("document title builder and hook", () => {
  afterEach(() => {
    document.title = APP_TITLE;
  });

  it("builds route and asset tab titles with optional open-break prefix", () => {
    expect(buildDocumentTitle()).toBe("Concord");
    expect(buildDocumentTitle({ page: "Sign in" })).toBe("Sign in - Concord");
    expect(buildDocumentTitle({ page: "Reconciliation", assetCode: "BENJI", openBreaks: 0 })).toBe(
      "Reconciliation - BENJI - Concord",
    );
    expect(buildDocumentTitle({ page: "Reconciliation", assetCode: "BENJI", openBreaks: 3 })).toBe(
      "(3) Reconciliation - BENJI - Concord",
    );
  });

  it("derives titles across routes, asset tabs, and overview open-break totals", () => {
    const benji = asset({
      id: "BENJI-1",
      code: "BENJI",
      openBreaks: { reconciliation: 2, controls: 1, actions: 0 },
    });
    const clean = asset({
      id: "CLEAN-1",
      code: "CLEAN",
      openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
    });

    expect(routeDocumentTitle(parseRoute("#/"), undefined, [benji, clean])).toBe("(3) All assets - Concord");
    expect(routeDocumentTitle(parseRoute("#/"), undefined, [clean])).toBe("All assets - Concord");
    expect(routeDocumentTitle(parseRoute("#/settings"))).toBe("Settings - Concord");
    expect(routeDocumentTitle(parseRoute("#/a/BENJI-1/reconciliation"), benji, [benji])).toBe(
      "(3) Reconciliation - BENJI - Concord",
    );
    expect(routeDocumentTitle(parseRoute("#/a/BENJI-1/holdings"), benji, [benji])).toBe(
      "(3) Holdings - BENJI - Concord",
    );
    expect(routeDocumentTitle(parseRoute("#/a/CLEAN-1/export"), clean, [clean])).toBe(
      "Audit export - CLEAN - Concord",
    );
  });

  it("updates document.title and restores Concord on unmount (sign-out)", () => {
    const { rerender, unmount } = renderHook(({ title }) => useDocumentTitle(title), {
      initialProps: { title: "(3) Reconciliation - BENJI - Concord" },
    });
    expect(document.title).toBe("(3) Reconciliation - BENJI - Concord");

    rerender({ title: "Settings - Concord" });
    expect(document.title).toBe("Settings - Concord");

    unmount();
    expect(document.title).toBe("Concord");
  });
});
