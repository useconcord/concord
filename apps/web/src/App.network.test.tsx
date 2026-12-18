import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "./App";
import { showOrg, type AssetSummary, type AuthConfig, type Me, type Network } from "./api";
import { mockApi, type MockApi } from "./test/mockApi";

const me: Me = {
  user: { id: "u1", email: "owner@example.com", name: "Owner", hasPassword: true, hasGoogle: false },
  org: { id: "org-one", name: "Test workspace" },
  role: "owner",
  orgs: [{ id: "org-one", name: "Test workspace", role: "owner" }],
};

const config: AuthConfig = {
  passwordHelp: null,
  signup: "open",
  google: false,
  ephemeral: false,
  networks: ["testnet", "mainnet"],
  defaultNetwork: "testnet",
};

function asset(id: string, network: Network, code: string): AssetSummary {
  return {
    id,
    network,
    code,
    name: `${code} token`,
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
}

const assets = [
  asset("TEST-ONE", "testnet", "TSTA"),
  asset("TEST-TWO", "testnet", "TSTB"),
  asset("MAIN-ONE", "mainnet", "MAINA"),
];

const NOTICE = /Testnet is a practice network/;

let mock: MockApi;

beforeEach(() => {
  showOrg(undefined);
  mock = mockApi({
    "GET /auth/config": config,
    "GET /auth/session": { me },
    "GET /overview": { networks: ["testnet", "mainnet"], assets },
    // The Reconciliation tab reads these on mount; both lists are empty.
    "GET /assets/TEST-ONE/reconciliations": [],
    "GET /assets/TEST-ONE/registers": [],
  });
});

afterEach(() => {
  mock.cleanup();
  showOrg(undefined);
});

/** The signed-in dashboard on the given hash, once the overview has loaded into the sidebar. */
async function open(hash: string) {
  window.location.hash = hash;
  render(<App />);
  await screen.findByRole("navigation", { name: "Assets" });
  await waitFor(() => expect(screen.queryByLabelText("Loading")).toBeNull());
}

function network(name: "Testnet" | "Mainnet") {
  return screen.getByRole("radio", { name });
}

function sidebarLinks() {
  return within(screen.getByRole("navigation", { name: "Assets" })).getAllByRole("link");
}

describe("network switcher in the dashboard shell", () => {
  it("returns to the overview and lists only that network's assets when the network is chosen on an asset page", async () => {
    const user = userEvent.setup();
    // Testnet is the default; a link to a mainnet asset brings the switcher to Mainnet.
    await open("#/a/MAIN-ONE/export");
    await waitFor(() => expect(network("Mainnet")).toHaveAttribute("aria-checked", "true"));
    expect(network("Testnet")).toHaveAttribute("aria-checked", "false");
    expect(sidebarLinks().map((a) => a.textContent)).toEqual(["All assets", "MAINA"]);

    await user.click(network("Testnet"));

    await waitFor(() => expect(window.location.hash).toBe("#/"));
    expect(network("Testnet")).toHaveAttribute("aria-checked", "true");
    expect(network("Mainnet")).toHaveAttribute("aria-checked", "false");
    expect(sidebarLinks().map((a) => a.textContent)).toEqual(["All assets", "TSTA", "TSTB"]);
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(localStorage.getItem("concord.network")).toBe("testnet");
  });

  it("stays on the page when the network is chosen away from an asset page", async () => {
    const user = userEvent.setup();
    await open("#/settings");

    await user.click(network("Mainnet"));

    expect(network("Mainnet")).toHaveAttribute("aria-checked", "true");
    expect(window.location.hash).toBe("#/settings");
  });

  it("flips the switcher to Mainnet and drops the testnet notice when the hash opens a mainnet asset", async () => {
    await open("#/");
    expect(network("Testnet")).toHaveAttribute("aria-checked", "true");
    expect(network("Mainnet")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(sidebarLinks().map((a) => a.textContent)).toEqual(["All assets", "TSTA", "TSTB"]);

    act(() => {
      window.location.hash = "#/a/MAIN-ONE/export";
    });

    await waitFor(() => expect(network("Mainnet")).toHaveAttribute("aria-checked", "true"));
    expect(network("Testnet")).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(await screen.findByRole("heading", { level: 1, name: "MAINA token" })).toBeInTheDocument();
    expect(sidebarLinks().map((a) => a.textContent)).toEqual(["All assets", "MAINA"]);
    expect(localStorage.getItem("concord.network")).toBe("mainnet");
  });

  it("keeps the current tab in every sidebar asset link", async () => {
    const user = userEvent.setup();
    await open("#/a/TEST-ONE/export");

    const links = () => sidebarLinks().filter((a) => a.textContent !== "All assets");
    expect(links().map((a) => a.getAttribute("href"))).toEqual(["#/a/TEST-ONE/export", "#/a/TEST-TWO/export"]);

    await user.click(
      within(screen.getByRole("navigation", { name: "Sections" })).getByRole("link", { name: "Reconciliation" }),
    );

    await waitFor(() => expect(window.location.hash).toBe("#/a/TEST-ONE/reconciliation"));
    expect(links().map((a) => a.getAttribute("href"))).toEqual([
      "#/a/TEST-ONE/reconciliation",
      "#/a/TEST-TWO/reconciliation",
    ]);
  });

  it("opens the other asset on the same tab from the sidebar", async () => {
    const user = userEvent.setup();
    await open("#/a/TEST-ONE/export");

    await user.click(screen.getByRole("link", { name: "TSTB" }));

    await waitFor(() => expect(window.location.hash).toBe("#/a/TEST-TWO/export"));
    expect(await screen.findByRole("heading", { level: 1, name: /^TSTB token/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "TSTB" })).toHaveAttribute("aria-current", "page");
    expect(network("Testnet")).toHaveAttribute("aria-checked", "true");
  });
});
