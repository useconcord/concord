import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, showOrg, type Me } from "./api";
import { App } from "./App";
import { mockApi, type MockApi, type MockRoute } from "./test/mockApi";

/**
 * A workspace switch in another tab that this one was not told about, as in a browser without
 * `BroadcastChannel`. The server then answers every call with a 409. Timers are faked.
 */

const orgs = [
  { id: "org-one", name: "First Capital", role: "owner" as const },
  { id: "org-two", name: "Second Capital", role: "owner" as const },
];
const meIn = (n: 0 | 1): Me => ({
  user: { id: "u1", email: "owner@example.com", name: "Owner", hasPassword: true, hasGoogle: false },
  org: { id: orgs[n]!.id, name: orgs[n]!.name },
  role: "owner",
  orgs,
});
const REFUSED = { error: "This tab is showing a different workspace. Reload it.", code: "different_workspace" };
const FIGURES = { networks: ["testnet"], assets: [] };

let mock: MockApi;
let session: Me | null;
let sessionRoute: MockRoute;
let overview: MockRoute;
const polls = () => mock.calls.filter((c) => c.path === "/overview").length;
const banner = () => screen.queryAllByRole("alertdialog");

beforeEach(() => {
  vi.useFakeTimers();
  showOrg(undefined);
  session = meIn(0);
  sessionRoute = { handler: () => ({ me: session }), status: 200 };
  overview = { handler: () => FIGURES, status: 200 };
  mock = mockApi({
    "GET /auth/config": () => ({
      signup: "open",
      google: false,
      ephemeral: false,
      networks: ["testnet"],
      defaultNetwork: "testnet",
      passwordHelp: null,
    }),
    "GET /auth/session": sessionRoute,
    "GET /overview": overview,
    "POST /taken": { handler: () => ({ error: "An account with this email already exists." }), status: 409 },
  });
  vi.stubGlobal("BroadcastChannel", undefined);
});

afterEach(() => {
  showOrg(undefined);
  vi.useRealTimers();
  mock.cleanup();
});

const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

/** Opens the dashboard on the first workspace, then refuses its next poll. */
async function openThenSwitchElsewhere() {
  render(<App />);
  await advance(0);
  refuse();
  await advance(30_000);
}
function refuse() {
  overview.status = 409;
  overview.handler = () => REFUSED;
}
function allow() {
  overview.status = 200;
  overview.handler = () => FIGURES;
}
const reload = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  await advance(0);
};

describe("a tab whose session moved to another workspace", () => {
  it("shows one banner, blocks the page and stops polling", async () => {
    await openThenSwitchElsewhere();
    expect(banner()).toHaveLength(1);
    expect(banner()[0]).toHaveTextContent("This tab still shows First Capital");
    expect(screen.getByRole("button", { name: "Reload" })).toHaveFocus();
    expect(screen.getByRole("main").closest("[inert]")).not.toBeNull();
    // The server's sentence is not repeated as an error note.
    expect(screen.queryByText(/showing a different workspace/)).toBeNull();

    const before = polls();
    await advance(5 * 60_000);
    expect(polls()).toBe(before);

    // Calls already on their way are refused too, without a second banner.
    await act(async () => void (await Promise.allSettled([api("/overview"), api("/overview")])));
    expect(banner()).toHaveLength(1);
  });

  it("moves to the session's workspace on Reload and polls again", async () => {
    await openThenSwitchElsewhere();
    session = meIn(1);
    allow();
    await reload();

    expect(banner()).toHaveLength(0);
    expect(screen.getByText("Second Capital")).toBeInTheDocument();
    expect(screen.queryByText("First Capital")).toBeNull();
    expect(screen.getByRole("main").closest("[inert]")).toBeNull();
    expect(mock.calls.at(-1)).toMatchObject({ path: "/overview", headers: { "x-concord-org": "org-two" } });
    const before = polls();
    await advance(30_000);
    expect(polls()).toBe(before + 1);
  });

  it("carries on when the session has come back to this workspace", async () => {
    await openThenSwitchElsewhere();
    allow();
    const before = polls();
    await reload();
    expect(banner()).toHaveLength(0);
    expect(screen.getByText("First Capital")).toBeInTheDocument();
    expect(polls()).toBe(before + 1);
    await advance(30_000);
    expect(polls()).toBe(before + 2);
  });

  it("keeps the banner and says why when Reload cannot ask the server", async () => {
    await openThenSwitchElsewhere();
    sessionRoute.status = 500;
    sessionRoute.handler = () => ({ error: "Something went wrong on the server." });
    await reload();
    expect(banner()[0]).toHaveTextContent("Something went wrong on the server.");
    expect(screen.getByRole("button", { name: "Reload" })).toBeEnabled();
  });

  it("goes to sign-in on Reload when the session is over", async () => {
    await openThenSwitchElsewhere();
    session = null;
    await reload();
    expect(banner()).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("ignores a refusal that arrives after the tab has moved on", async () => {
    await openThenSwitchElsewhere();
    let answer!: (body: unknown) => void;
    overview.handler = () => new Promise((resolve) => (answer = resolve));
    const late = api("/overview").catch((e: Error) => e.message);
    await advance(0);
    const answerLate = answer;

    session = meIn(1);
    overview.handler = () => FIGURES;
    await reload();
    // `status` is read when the held answer is sent, so it is still the 409.
    overview.status = 409;
    await act(async () => {
      answerLate(REFUSED);
      expect(await late).toBe(REFUSED.error);
    });
    expect(banner()).toHaveLength(0);
  });

  it("leaves other conflicts to the form that caused them", async () => {
    render(<App />);
    await advance(0);
    await act(async () => void (await api("/taken", { method: "POST" }).catch(() => undefined)));
    expect(banner()).toHaveLength(0);
  });
});
