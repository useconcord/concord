import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, it } from "vitest";
import { App } from "./App";
import type { AssetSummary } from "./api";
import indexHtml from "../index.html?raw";
import { expectNoViolations } from "./test/axe";
import { mockApi } from "./test/mockApi";

/**
 * The whole app on a real document, through the real session provider. Rules that judge a page
 * rather than a fragment (one `main`, a first-level heading, landmarks that are not nested) can only
 * be checked here, so the screens that sit inside the shell are checked on their own in
 * `a11y.test.tsx` and the shell itself is checked here.
 */

const me = {
  user: { id: "user-owner", email: "owner@example.com", name: "Workspace Owner", hasPassword: true, hasGoogle: false },
  org: { id: "org-1", name: "Test Workspace" },
  role: "owner",
  orgs: [{ id: "org-1", name: "Test Workspace", role: "owner" }],
};
const config = {
  signup: "open",
  google: false,
  ephemeral: false,
  networks: ["mainnet", "testnet"],
  defaultNetwork: "mainnet",
};

const asset: AssetSummary = {
  id: `C${"A".repeat(55)}`,
  network: "mainnet",
  code: "BOND",
  issuer: `G${"A".repeat(54)}B`,
  name: "Example Bond 2030",
  decimals: 7,
  state: "ready",
  startMode: "baseline",
  baselineLedger: 100,
  syncedLedger: 250,
  syncedAt: "2026-06-01T10:00:00.000Z",
  ignore: [],
  supply: "1000000000",
  holderCount: 2,
  eventCount: 14,
  incomplete: false,
  lastRun: null,
  openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
};

/** jsdom starts with an empty document; take the language and title the real page ships with. */
beforeEach(() => {
  const page = new DOMParser().parseFromString(indexHtml, "text/html");
  document.documentElement.lang = page.documentElement.lang;
  document.title = page.title;
});

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  location.hash = "";
});

describe("accessibility: the whole app", () => {
  it("signed out, on the sign-in page", async () => {
    cleanup = mockApi({ "GET /auth/config": config, "GET /auth/session": { me: null } }).cleanup;
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Sign in" });
    await expectNoViolations(document);
  });

  it("signed in, on the overview with one asset", async () => {
    cleanup = mockApi({
      "GET /auth/config": config,
      "GET /auth/session": { me },
      "GET /overview": { networks: ["mainnet", "testnet"], assets: [asset] },
    }).cleanup;
    render(<App />);
    await screen.findByRole("link", { name: /Example Bond 2030/ });
    await expectNoViolations(document);
  });
});
