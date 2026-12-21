import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UNAUTHORIZED, showOrg, type Me } from "./api";
import { SessionProvider, useSession } from "./session";

/**
 * Two providers on one page stand in for two tabs, joined by a channel that behaves like the
 * browser's: it delivers later, to every open channel of that name but the sender.
 */
class FakeChannel {
  static open = new Set<FakeChannel>();
  static sent: unknown[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) {
    FakeChannel.open.add(this);
  }
  postMessage(data: unknown) {
    FakeChannel.sent.push(data);
    for (const other of FakeChannel.open) {
      if (other !== this && other.name === this.name) {
        queueMicrotask(() => FakeChannel.open.has(other) && other.onmessage?.({ data }));
      }
    }
  }
  close() {
    FakeChannel.open.delete(this);
  }
}

const orgs = [
  { id: "org-one", name: "One", role: "owner" as const },
  { id: "org-two", name: "Two", role: "member" as const },
];
const meIn = (n: 0 | 1): Me => ({
  user: { id: "u1", email: "owner@example.com", name: "Owner", hasPassword: true, hasGoogle: false },
  org: { id: orgs[n]!.id, name: orgs[n]!.name },
  role: orgs[n]!.role,
  orgs,
});
const config = {
  signup: "open",
  google: false,
  ephemeral: false,
  networks: ["testnet"],
  defaultNetwork: "testnet",
  passwordHelp: null,
};

/** What the server holds for the shared cookie. */
let server: Me | null;
let paths: string[];
/** When set, answers the next session question instead of `server`. */
let heldSession: Promise<Response> | undefined;

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

function Tab({ name }: { name: string }) {
  const { me, adopt, signOut } = useSession();
  return (
    <section aria-label={name}>
      <output>{me ? me.org.name : "signed out"}</output>
      <button onClick={() => void signOut()}>Sign out</button>
      <button
        onClick={() => {
          server = meIn(1);
          void adopt(server);
        }}
      >
        Switch
      </button>
      <button onClick={() => void adopt(null)}>Delete workspace</button>
      <button onClick={() => void adopt()}>Reread</button>
    </section>
  );
}

const open = (name: string) =>
  render(
    <SessionProvider fallback={() => <p>starting {name}</p>}>
      <Tab name={name} />
    </SessionProvider>,
  );
const tab = (name: string) => within(screen.getByRole("region", { name }));
const shows = (name: string, text: string) => expect(tab(name).getByRole("status")).toHaveTextContent(text);
const press = (name: string, button: string) =>
  userEvent.setup().click(tab(name).getByRole("button", { name: button }));
const sessionReads = () => paths.filter((p) => p === "/api/auth/session").length;

async function openBoth() {
  const a = open("A");
  const b = open("B");
  await waitFor(() => shows("A", "One"));
  await waitFor(() => shows("B", "One"));
  paths.length = 0;
  return { a, b };
}

beforeEach(() => {
  server = meIn(0);
  paths = [];
  heldSession = undefined;
  FakeChannel.open.clear();
  FakeChannel.sent = [];
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      paths.push(url);
      if (url === "/api/auth/config") return Promise.resolve(json(config));
      if (url === "/api/auth/session") {
        const held = heldSession;
        heldSession = undefined;
        return held ?? Promise.resolve(json({ me: server }));
      }
      if (url === "/api/auth/signout") server = null;
      return Promise.resolve(json({ ok: true }));
    }),
  );
});

afterEach(() => {
  showOrg(undefined);
  vi.unstubAllGlobals();
});

describe("SessionProvider across tabs", () => {
  it("signs the other tab out, without asking the server and without an echo", async () => {
    await openBoth();
    await press("A", "Sign out");
    await waitFor(() => shows("B", "signed out"));
    shows("A", "signed out");
    expect(FakeChannel.sent).toEqual(["signout"]);
    expect(paths).toEqual(["/api/auth/signout"]);
  });

  it("signs the other tab out when the workspace is deleted", async () => {
    await openBoth();
    await press("A", "Delete workspace");
    await waitFor(() => shows("B", "signed out"));
    expect(FakeChannel.sent).toEqual(["signout"]);
  });

  it("moves the other tab to the new workspace with one question and no echo", async () => {
    await openBoth();
    await press("A", "Switch");
    await waitFor(() => shows("B", "Two"));
    expect(FakeChannel.sent).toEqual(["switch-org"]);
    expect(sessionReads()).toBe(1);
  });

  it("announces a change found by asking the server again, and nothing when there is none", async () => {
    await openBoth();
    await press("A", "Reread");
    await waitFor(() => expect(sessionReads()).toBe(1));
    expect(FakeChannel.sent).toEqual([]);

    server = meIn(1);
    await press("A", "Reread");
    await waitFor(() => shows("B", "Two"));
    expect(FakeChannel.sent).toEqual(["switch-org"]);
  });

  it("stays signed out when an answer from before the sign-out arrives late", async () => {
    await openBoth();
    let answer!: (r: Response) => void;
    heldSession = new Promise((resolve) => (answer = resolve));
    await press("A", "Switch");
    await waitFor(() => expect(sessionReads()).toBe(1));
    await press("A", "Sign out");
    await waitFor(() => shows("B", "signed out"));

    await act(async () => answer(json({ me: meIn(1) })));
    shows("B", "signed out");
    expect(FakeChannel.sent).toEqual(["switch-org", "signout"]);
  });

  it("keeps its view when it cannot ask the server about a switch", async () => {
    await openBoth();
    heldSession = Promise.resolve(new Response("{}", { status: 500 }));
    await press("A", "Switch");
    await waitFor(() => expect(sessionReads()).toBe(1));
    await act(async () => {});
    shows("B", "One");
  });

  it("leaves a tab on the sign-in page alone, and ignores messages it does not know", async () => {
    await openBoth();
    await press("A", "Sign out");
    await waitFor(() => shows("B", "signed out"));
    server = meIn(1);
    paths.length = 0;
    const stranger = new FakeChannel("concord-session");
    await act(async () => {
      for (const message of ["switch-org", "hello", null, { type: "signout" }]) stranger.postMessage(message);
    });
    shows("B", "signed out");
    expect(paths).toEqual([]);
  });

  it("does not announce an expired session", async () => {
    await openBoth();
    await act(async () => void window.dispatchEvent(new Event(UNAUTHORIZED)));
    shows("A", "signed out");
    expect(FakeChannel.sent).toEqual([]);
  });

  it("closes its channel when it goes away", async () => {
    const { a, b } = await openBoth();
    expect(FakeChannel.open.size).toBe(2);
    a.unmount();
    b.unmount();
    expect(FakeChannel.open.size).toBe(0);
  });

  it.each([
    ["is missing", undefined],
    [
      "cannot be opened",
      class {
        constructor() {
          throw new DOMException("denied", "SecurityError");
        }
      },
    ],
  ])("works on its own when BroadcastChannel %s", async (_name, channel) => {
    vi.stubGlobal("BroadcastChannel", channel);
    await openBoth();
    await press("A", "Switch");
    await waitFor(() => shows("A", "Two"));
    await press("A", "Sign out");
    await waitFor(() => shows("A", "signed out"));
    shows("B", "One");
  });
});
