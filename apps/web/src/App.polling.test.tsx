import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetSummary, Me, Overview } from "./api";
import { showOrg } from "./api";
import { App } from "./App";
import { mockApi, type MockApi } from "./test/mockApi";

/**
 * The shell keeps the figures current on its own: every 4 seconds while an asset is still being
 * indexed, every 30 seconds otherwise. A poll that fails leaves the table where it is and says the
 * figures may be old. Timers are faked, so the counts below are exact.
 */

const me: Me = {
  user: { id: "u1", email: "owner@example.com", name: "Owner", hasPassword: true, hasGoogle: false },
  org: { id: "org-one", name: "Test workspace" },
  role: "owner",
  orgs: [{ id: "org-one", name: "Test workspace", role: "owner" }],
};

const config = {
  signup: "open",
  google: false,
  ephemeral: false,
  networks: ["testnet", "mainnet"],
  defaultNetwork: "mainnet",
};

const asset = (over: Partial<AssetSummary> = {}): AssetSummary => ({
  id: "ast_1",
  network: "mainnet",
  code: "BENJI",
  issuer: "GDKRY7GNU3CJQX6FMT2BIPW5ELSZAHOV4DKRY7GNU3CJQX6FMT2BIPW5",
  name: "Benji Fund",
  decimals: 7,
  state: "ready",
  startMode: "baseline",
  ignore: [],
  supply: "1000",
  holderCount: 3,
  eventCount: 10,
  incomplete: false,
  lastRun: null,
  openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
  ...over,
});

const indexing = () => asset({ state: "indexing" });
const ready = () => asset({ state: "ready" });

let mock: MockApi;
/** What `/overview` answers with next. A function can throw to make the poll fail. */
let answer: () => Overview;
const overview = (...assets: AssetSummary[]): Overview => ({ networks: ["mainnet", "testnet"], assets });
const polls = () => mock.calls.filter((c) => c.path === "/overview").length;

beforeEach(() => {
  vi.useFakeTimers();
  showOrg(undefined);
  localStorage.clear();
  location.hash = "#/";
  answer = () => overview(indexing());
  mock = mockApi({
    "GET /auth/config": () => config,
    "GET /auth/session": () => ({ me }),
    "GET /overview": () => answer(),
  });
});

afterEach(() => {
  cleanup();
  showOrg(undefined);
  vi.useRealTimers();
  mock.cleanup();
});

/** Lets pending promises settle, then moves the clock on by `ms`. */
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Mounts the app and lets the sign-in check and the first `/overview` finish. */
async function mount() {
  const view = render(<App />);
  await advance(0);
  return view;
}

describe("shell polling while an asset is indexing", () => {
  it("asks for the overview once at mount, and shows the asset", async () => {
    await mount();
    expect(polls()).toBe(1);
    expect(screen.getByText("Benji Fund")).toBeInTheDocument();
    expect(screen.getByText("Indexing")).toBeInTheDocument();
  });

  it("asks again every 4 seconds: not at 3.999, then at 4, 8 and 12", async () => {
    await mount();
    expect(polls()).toBe(1);

    await advance(3_999);
    expect(polls()).toBe(1);
    await advance(1);
    expect(polls()).toBe(2);

    await advance(3_999);
    expect(polls()).toBe(2);
    await advance(1);
    expect(polls()).toBe(3);

    await advance(4_000);
    expect(polls()).toBe(4);
  });

  it("does not wait for 30 seconds: by then it has asked eight times", async () => {
    await mount();
    // In steps, because a poll is only sent once the render after the last one has run.
    for (let i = 0; i < 7; i++) await advance(4_000);
    await advance(2_000);
    // Once at mount, then at 4, 8, 12, 16, 20, 24 and 28 seconds.
    expect(polls()).toBe(8);
  });
});

describe("shell polling once nothing is indexing", () => {
  it("slows to 30 seconds from the moment the asset is ready", async () => {
    await mount();
    expect(polls()).toBe(1);

    // The poll at 4 seconds finds the asset ready.
    answer = () => overview(ready());
    await advance(4_000);
    expect(polls()).toBe(2);
    expect(screen.queryByText("Indexing")).toBeNull();

    // The old 4 second timer is gone: nothing at 8 seconds, nor at 33.999.
    await advance(4_000);
    expect(polls()).toBe(2);
    await advance(25_999);
    expect(polls()).toBe(2);

    // 30 seconds after the poll that found it ready.
    await advance(1);
    expect(polls()).toBe(3);
    await advance(30_000);
    expect(polls()).toBe(4);
  });

  it("polls every 30 seconds from the start when nothing was ever indexing", async () => {
    answer = () => overview(ready());
    await mount();
    expect(polls()).toBe(1);

    await advance(29_999);
    expect(polls()).toBe(1);
    await advance(1);
    expect(polls()).toBe(2);
    await advance(30_000);
    expect(polls()).toBe(3);
  });

  it("polls every 30 seconds with no assets at all", async () => {
    answer = () => overview();
    await mount();
    await advance(29_999);
    expect(polls()).toBe(1);
    await advance(1);
    expect(polls()).toBe(2);
  });

  it("speeds up to 4 seconds again when a new asset starts indexing", async () => {
    answer = () => overview(ready());
    await mount();

    answer = () => overview(ready(), asset({ id: "ast_2", code: "TBILL", name: "T-Bill Fund", state: "indexing" }));
    await advance(30_000);
    expect(polls()).toBe(2);
    expect(screen.getByText("T-Bill Fund")).toBeInTheDocument();

    await advance(3_999);
    expect(polls()).toBe(2);
    await advance(1);
    expect(polls()).toBe(3);
  });

  it("an indexing asset on the other network still speeds the poll up", async () => {
    // The shell looks at every asset the workspace has, not only the ones on the network on show.
    answer = () =>
      overview(
        ready(),
        asset({ id: "ast_t", network: "testnet", code: "TEST", name: "Test Asset", state: "indexing" }),
      );
    await mount();
    await advance(4_000);
    expect(polls()).toBe(2);
  });
});

describe("shell polling when a poll fails", () => {
  const failOnce = (message: string, status = 500) => {
    answer = () => {
      throw Object.assign(new Error(message), { status });
    };
  };

  it("keeps the table and says the figures may be out of date, with the reason", async () => {
    answer = () => overview(ready());
    await mount();
    expect(screen.getByText("Benji Fund")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();

    // The mock turns a thrown error into a 500 whose error text is the thrown one.
    failOnce("the indexer is restarting");
    await advance(30_000);

    expect(polls()).toBe(2);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toMatch(/^Figures may be out of date\. /);
    expect(alert.textContent).toContain("the indexer is restarting");
    // What was there stays there.
    expect(screen.getByText("Benji Fund")).toBeInTheDocument();
    expect(screen.getByText("Watched assets")).toBeInTheDocument();
  });

  it("clears the note when the next poll works, and shows the new figures", async () => {
    answer = () => overview(ready());
    await mount();
    failOnce("the indexer is restarting");
    await advance(30_000);
    expect(screen.getByRole("alert")).toBeInTheDocument();

    answer = () => overview(asset({ name: "Benji Fund II" }));
    await advance(30_000);

    expect(polls()).toBe(3);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Benji Fund II")).toBeInTheDocument();
  });

  it("keeps polling at the same pace after a failure", async () => {
    answer = () => overview(indexing());
    await mount();
    failOnce("busy");
    await advance(4_000);
    await advance(4_000);
    await advance(4_000);

    // Mount, then 4, 8 and 12 seconds, every one of them failing.
    expect(polls()).toBe(4);
    expect(screen.getByText("Benji Fund")).toBeInTheDocument();
    expect(screen.getByRole("alert").textContent).toMatch(/^Figures may be out of date\. /);
  });

  it("shows the plain error, without the out-of-date wording, when there is nothing to keep", async () => {
    failOnce("the database is down");
    await mount();

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("the database is down");
    expect(alert.textContent).not.toContain("Figures may be out of date");
    expect(screen.queryByText("Watched assets")).toBeNull();
  });

  it("recovers from a first failure on the next poll", async () => {
    failOnce("the database is down");
    await mount();
    expect(screen.getByRole("alert")).toBeInTheDocument();

    answer = () => overview(ready());
    await advance(30_000);

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Benji Fund")).toBeInTheDocument();
  });
});

describe("shell polling when the page goes away", () => {
  it("stops asking when the app is unmounted", async () => {
    const view = await mount();
    await advance(4_000);
    expect(polls()).toBe(2);

    view.unmount();
    await advance(120_000);
    expect(polls()).toBe(2);
  });

  it("stops asking when unmounted while only the slow poll is running", async () => {
    answer = () => overview(ready());
    const view = await mount();
    view.unmount();
    await advance(120_000);
    expect(polls()).toBe(1);
  });
});

describe("shell polling when answers arrive out of order", () => {
  /** An `/overview` whose second answer is held back until `release` is called. */
  function holdSecond(first: Overview, third: Overview) {
    let release: (answer: () => Overview | Promise<Overview>) => void = () => undefined;
    const held = new Promise<() => Overview | Promise<Overview>>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    mock.cleanup();
    mock = mockApi({
      "GET /auth/config": () => config,
      "GET /auth/session": () => ({ me }),
      "GET /overview": async () => {
        calls += 1;
        if (calls === 1) return first;
        if (calls === 2) return (await held)();
        return third;
      },
    });
    return release;
  }

  it("ignores an older answer that comes in after a newer one", async () => {
    const release = holdSecond(overview(indexing()), overview(asset({ name: "Newer Fund", state: "ready" })));
    await mount();
    await advance(4_000); // the second request is sent and held
    await advance(4_000); // the third is sent and answered
    expect(screen.getByText("Newer Fund")).toBeInTheDocument();

    release(() => overview(asset({ name: "Older Fund", state: "indexing" })));
    await advance(0);

    expect(screen.getByText("Newer Fund")).toBeInTheDocument();
    expect(screen.queryByText("Older Fund")).toBeNull();
  });

  it("ignores an older failure that comes in after a newer success", async () => {
    const release = holdSecond(overview(indexing()), overview(asset({ name: "Newer Fund", state: "ready" })));
    await mount();
    await advance(4_000);
    await advance(4_000);
    expect(screen.queryByRole("alert")).toBeNull();

    release(() => {
      throw new Error("too late to matter");
    });
    await advance(0);

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Newer Fund")).toBeInTheDocument();
  });
});
