import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { showOrg, type AuthConfig, type Me } from "./api";
import { SessionProvider, useSession } from "./session";

/**
 * Which network the dashboard shows is a choice kept in `localStorage` under `concord.network`. It has
 * to survive a reload, and it must never be able to break the app: the stored value can be anything,
 * the server may not offer it, and the browser may refuse to read or write storage at all (private
 * windows, blocked site data). Storage is made to fail with spies on `Storage.prototype`, so the
 * provider meets the same errors a real browser would raise.
 */

const KEY = "concord.network";

const me: Me = {
  user: { id: "u1", email: "owner@example.com", name: "Owner", hasPassword: true, hasGoogle: false },
  org: { id: "org-one", name: "Test workspace" },
  role: "owner",
  orgs: [{ id: "org-one", name: "Test workspace", role: "owner" }],
};

function configOf(over: Partial<AuthConfig> = {}): AuthConfig {
  return {
    passwordHelp: null,
    signup: "open",
    google: false,
    ephemeral: false,
    networks: ["mainnet", "testnet"],
    defaultNetwork: "mainnet",
    ...over,
  };
}

function serve(config: AuthConfig) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = String(url);
      const body = path === "/api/auth/config" ? config : path === "/api/auth/session" ? { me } : {};
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
}

function Probe() {
  const { network, setNetwork } = useSession();
  return (
    <div>
      <output data-testid="network">{network}</output>
      <button onClick={() => setNetwork("mainnet")}>Use mainnet</button>
      <button onClick={() => setNetwork("testnet")}>Use testnet</button>
    </div>
  );
}

function mount(config: AuthConfig) {
  serve(config);
  return render(
    <SessionProvider fallback={(error) => <div data-testid="fallback">{error ?? "starting"}</div>}>
      <Probe />
    </SessionProvider>,
  );
}

/** Waits for the provider to finish booting and returns the network it shows. */
async function shown() {
  return (await screen.findByTestId("network")).textContent;
}

/** Makes the named Storage methods throw, the way a browser with site data blocked does. */
function breakStorage(...methods: Array<"getItem" | "setItem" | "removeItem">) {
  return Object.fromEntries(
    methods.map((method) => [
      method,
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      }),
    ]),
  ) as Record<(typeof methods)[number], ReturnType<typeof vi.spyOn>>;
}

/** Errors that reached the window uncaught, such as one thrown inside an event handler. */
let uncaught: unknown[] = [];
const record = (event: ErrorEvent) => {
  event.preventDefault();
  uncaught.push(event.error ?? event.message);
};

beforeEach(() => {
  showOrg(undefined);
  localStorage.clear();
  uncaught = [];
  window.addEventListener("error", record);
});

afterEach(() => {
  window.removeEventListener("error", record);
  showOrg(undefined);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  // Every test here must finish without an exception escaping the provider.
  expect(uncaught).toEqual([]);
});

describe("the network the session starts on", () => {
  it.each([
    ["testnet", "mainnet"],
    ["mainnet", "testnet"],
  ] as const)("is the stored %s when the server offers it, even though its default is %s", async (stored, fallback) => {
    localStorage.setItem(KEY, stored);
    mount(configOf({ defaultNetwork: fallback }));
    expect(await shown()).toBe(stored);
  });

  it("is the server's default when nothing is stored", async () => {
    mount(configOf({ defaultNetwork: "testnet" }));
    expect(await shown()).toBe("testnet");
  });

  it("is the server's default when the stored one is not among the networks the server offers", async () => {
    localStorage.setItem(KEY, "mainnet");
    mount(configOf({ networks: ["testnet"], defaultNetwork: "testnet" }));
    expect(await shown()).toBe("testnet");
  });

  it.each([
    ["a network that does not exist", "devnet"],
    ["an empty string", ""],
    ["the right word in capitals", "TESTNET"],
    ["the right word in quotes, as JSON would write it", '"testnet"'],
    ["the right word with a space", "testnet "],
    ["the word null", "null"],
    ["an object", '{"network":"testnet"}'],
    ["a very long string", "x".repeat(10_000)],
  ])("ignores %s in storage and uses the server's default", async (_name, stored) => {
    localStorage.setItem(KEY, stored);
    mount(configOf({ defaultNetwork: "mainnet" }));
    expect(await shown()).toBe("mainnet");
  });

  it("does not overwrite a garbage value just by starting up", async () => {
    localStorage.setItem(KEY, "devnet");
    mount(configOf());
    await shown();
    expect(localStorage.getItem(KEY)).toBe("devnet");
  });

  it("is the server's default when reading storage throws, and the app still starts", async () => {
    const { getItem } = breakStorage("getItem");
    mount(configOf({ defaultNetwork: "testnet" }));
    expect(await shown()).toBe("testnet");
    expect(getItem).toHaveBeenCalledWith(KEY);
    expect(screen.queryByTestId("fallback")).toBeNull();
  });

  it("still starts when removing the old keys throws as well", async () => {
    // The provider also clears two keys left by earlier builds; a browser that blocks storage blocks that too.
    const { removeItem } = breakStorage("getItem", "setItem", "removeItem");
    mount(configOf({ defaultNetwork: "testnet" }));
    expect(await shown()).toBe("testnet");
    expect(removeItem).toHaveBeenCalled();
    expect(screen.queryByTestId("fallback")).toBeNull();
  });
});

describe("choosing a network", () => {
  it("switches the network shown and stores the choice", async () => {
    mount(configOf({ defaultNetwork: "mainnet" }));
    expect(await shown()).toBe("mainnet");

    await userEvent.click(screen.getByRole("button", { name: "Use testnet" }));
    expect(screen.getByTestId("network")).toHaveTextContent("testnet");
    expect(localStorage.getItem(KEY)).toBe("testnet");
  });

  it("is remembered by the next visit", async () => {
    const first = mount(configOf({ defaultNetwork: "mainnet" }));
    await shown();
    await userEvent.click(screen.getByRole("button", { name: "Use testnet" }));
    first.unmount();

    mount(configOf({ defaultNetwork: "mainnet" }));
    expect(await shown()).toBe("testnet");
  });

  it("can be switched back, and the last choice is the one stored", async () => {
    mount(configOf({ defaultNetwork: "mainnet" }));
    await shown();
    await userEvent.click(screen.getByRole("button", { name: "Use testnet" }));
    await userEvent.click(screen.getByRole("button", { name: "Use mainnet" }));
    expect(screen.getByTestId("network")).toHaveTextContent("mainnet");
    expect(localStorage.getItem(KEY)).toBe("mainnet");
  });

  it("still switches for this visit when writing storage throws, and does not throw", async () => {
    const { setItem } = breakStorage("setItem");
    mount(configOf({ defaultNetwork: "mainnet" }));
    await shown();

    await userEvent.click(screen.getByRole("button", { name: "Use testnet" }));
    expect(setItem).toHaveBeenCalledWith(KEY, "testnet");
    expect(screen.getByTestId("network")).toHaveTextContent("testnet");
    expect(screen.queryByTestId("fallback")).toBeNull();

    // Nothing was kept, so a new visit starts from the default again.
    vi.restoreAllMocks();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("keeps the server's default on screen when asked for a network the server does not offer", async () => {
    mount(configOf({ networks: ["mainnet"], defaultNetwork: "mainnet" }));
    await shown();

    await userEvent.click(screen.getByRole("button", { name: "Use testnet" }));
    await waitFor(() => expect(localStorage.getItem(KEY)).toBe("testnet"));
    expect(screen.getByTestId("network")).toHaveTextContent("mainnet");
  });

  it("starts on the stored network again if the server offers it once more", async () => {
    // The choice survives a server that stopped offering it for a while.
    localStorage.setItem(KEY, "testnet");
    const first = mount(configOf({ networks: ["mainnet"], defaultNetwork: "mainnet" }));
    expect(await shown()).toBe("mainnet");
    first.unmount();

    mount(configOf({ networks: ["mainnet", "testnet"], defaultNetwork: "mainnet" }));
    expect(await shown()).toBe("testnet");
  });
});
