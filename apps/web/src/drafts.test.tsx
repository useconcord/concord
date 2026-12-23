import { act, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UNAUTHORIZED, showOrg, type Action, type AssetSummary, type Break, type Me } from "./api";
import { App } from "./App";
import { clearDrafts, draftKey, openDrafts, readDraft } from "./drafts";

/** The whole dashboard over a stubbed server, because what loses a form is `App` replacing its screen. */

// Each test loads the dashboard twice, which takes longer than the default waits on a busy machine.
vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 10_000 });

const member = (id: string, orgId = "org-one"): Me => ({
  user: { id, email: `${id}@example.com`, name: id, hasPassword: true, hasGoogle: false },
  org: { id: orgId, name: orgId },
  role: "owner",
  orgs: [{ id: orgId, name: orgId, role: "owner" }],
});

const asset: AssetSummary = {
  id: "FUND",
  network: "testnet",
  code: "FUND",
  name: "Fund units",
  decimals: 7,
  state: "ready",
  startMode: "baseline",
  startLedger: 1,
  baselineLedger: 1,
  syncedLedger: 100,
  syncedAt: "2026-12-17T10:00:00Z",
  ignore: [],
  supply: "1000",
  holderCount: 5,
  eventCount: 10,
  incomplete: false,
  lastRun: null,
  openBreaks: { reconciliation: 0, controls: 0, actions: 1 },
};

const finding: Break = {
  scope: "distribution",
  type: "UNDERPAID",
  severity: "high",
  key: "dist:H1",
  fingerprint: "fp-1",
  message: "Paid less than was due.",
  noteScope: "action:7",
  status: "open",
  note: null,
  noteAuthor: null,
  noteAt: null,
  noteStale: false,
};

const action: Action = {
  id: 7,
  type: "dividend",
  label: "Q4 dividend",
  recordTime: "2026-12-17T10:00:00Z",
  params: { ratePerUnit: "0.05", payAsset: "FUND" },
  state: "breaks",
  reconciledAt: "2026-12-17T10:01:00Z",
  snapshot: null,
  result: {
    reconciledThrough: "2026-12-17T10:01:00Z",
    warnings: [],
    flowAsset: { id: "FUND", code: "FUND" },
    summary: { holders: 1, expectedTotal: "2", observedTotal: "1", difference: "-1", breakCount: 1 },
    lines: [],
    breaks: [finding],
  },
  openBreaks: 1,
};

/** Who the next sign-in is, and who holds the session now. */
let nextMember: Me;
let session: Me | null;
let actions: Action[];
let writes: string[];

beforeEach(() => {
  nextMember = member("ann");
  session = nextMember;
  actions = [action];
  writes = [];
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url).replace("/api", "");
      const method = init?.method ?? "GET";
      if (path === "/auth/signin") session = nextMember;
      if (path === "/auth/signout") session = null;
      if (method !== "GET" && !path.startsWith("/auth/")) {
        writes.push(`${method} ${path}`);
        if (!session) return answer({ error: "Sign in to continue." }, 401);
      }
      if (path === "/auth/config")
        return answer({
          signup: "open",
          google: false,
          ephemeral: false,
          networks: ["testnet"],
          defaultNetwork: "testnet",
          passwordHelp: null,
        });
      if (path === "/auth/session") return answer({ me: session });
      if (path === "/auth/signin") return answer(session);
      if (path === "/overview") return answer({ assets: [asset] });
      if (path === "/assets/FUND/actions") return answer(method === "POST" ? { ...action, id: 8 } : actions);
      if (path.includes("/events")) return answer([]);
      return answer({ ok: true });
    }),
  );
});

afterEach(() => {
  showOrg(undefined);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const openActions = (query = "") => {
  window.location.hash = `#/a/FUND/actions${query}`;
  return render(<App />);
};
const noteField = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: /^Note/ });
const labelField = () => screen.findByRole<HTMLInputElement>("textbox", { name: /^Label/ });
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole("button", { name }));

async function expire() {
  session = null;
  await act(async () => void window.dispatchEvent(new Event(UNAUTHORIZED)));
}

async function signIn() {
  type(await screen.findByLabelText("Email"), "ann@example.com");
  type(screen.getByLabelText(/^Password/), "correct horse");
  await press("Sign in");
}

const REVIEW = "?action=7&break=dist%3AH1";
const LONG = "é\"n".repeat(1334).slice(0, 4000);

describe("drafts across an expired session", () => {
  it("brings back a 4000-character sign-off note, then drops it once saved", async () => {
    openActions(REVIEW);
    type(await noteField(), LONG);

    // The save itself is what finds the session gone.
    session = null;
    await press("Resolve");
    await screen.findByLabelText("Email");
    expect(screen.queryByRole("textbox", { name: /^Note/ })).toBeNull();

    await signIn();
    expect((await noteField()).value).toBe(LONG);
    expect(LONG).toHaveLength(4000);

    await press("Resolve");
    await waitFor(() => expect(screen.queryByRole("textbox", { name: /^Note/ })).toBeNull());
    expect(writes).toHaveLength(2);
    await press("Review");
    expect((await noteField()).value).toBe("");
  });

  it("brings back the note shared by selected breaks", async () => {
    openActions();
    fireEvent.click(await screen.findByLabelText("Select all visible breaks"));
    type(screen.getByLabelText(/^Shared note/), "Same cause");
    await expire();
    await signIn();
    fireEvent.click(await screen.findByLabelText("Select all visible breaks"));
    expect(screen.getByLabelText(/^Shared note/)).toHaveValue("Same cause");

    await press("Resolve selected");
    await waitFor(() => expect(screen.queryByLabelText(/^Shared note/)).toBeNull());
    await expire();
    await signIn();
    fireEvent.click(await screen.findByLabelText("Select all visible breaks"));
    expect(screen.getByLabelText(/^Shared note/)).toHaveValue("");
  });

  it("reopens a new corporate action with every field, then drops it once saved", async () => {
    actions = [];
    openActions();
    await press("New action");
    fireEvent.change(screen.getByLabelText(/^Type/), { target: { value: "split" } });
    type(await labelField(), "Three for one");
    type(screen.getByLabelText(/^Record time/), "2026-12-20T09:30");
    type(screen.getByLabelText(/^New units/), "3");
    await expire();
    await signIn();

    expect(await labelField()).toHaveValue("Three for one");
    expect(screen.getByLabelText(/^Type/)).toHaveValue("split");
    expect(screen.getByLabelText(/^Record time/)).toHaveValue("2026-12-20T09:30");
    expect(screen.getByLabelText(/^New units/)).toHaveValue("3");

    await press("Snapshot and reconcile");
    await waitFor(() => expect(screen.queryByRole("textbox", { name: /^Label/ })).toBeNull());
    expect(writes).toEqual(["POST /assets/FUND/actions"]);
    await press("New action");
    expect(await labelField()).toHaveValue("");
  });

  it("reopens the edit of an existing action, and Cancel discards it", async () => {
    openActions("?action=7");
    await press("Edit");
    type(await labelField(), "Q4 dividend, corrected");
    await expire();
    await signIn();
    expect(await labelField()).toHaveValue("Q4 dividend, corrected");

    await press("Cancel");
    await press("Edit");
    expect(await labelField()).toHaveValue("Q4 dividend");
  });

  it("does not reopen a form nobody typed in", async () => {
    openActions("?action=7");
    await press("Edit");
    await labelField();
    await expire();
    await signIn();
    await screen.findByRole("button", { name: "Edit" });
    expect(screen.queryByRole("textbox", { name: /^Label/ })).toBeNull();
  });
});

describe("whose drafts they are", () => {
  const stored = () => Object.keys(sessionStorage).filter((k) => k.startsWith("concord.draft"));

  it("deletes them on sign-out", async () => {
    openActions(REVIEW);
    type(await noteField(), "Not for keeping");
    expect(stored()).not.toEqual([]);
    await press("Sign out");
    await screen.findByLabelText("Email");
    expect(stored()).toEqual([]);

    await signIn();
    expect((await noteField()).value).toBe("");
  });

  it("deletes them when another tab signs out, even after this one expired", async () => {
    let channel: { onmessage?: (e: { data: string }) => void } = {};
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        constructor() {
          channel = this as typeof channel;
        }
        postMessage() {}
        close() {}
      },
    );
    openActions(REVIEW);
    type(await noteField(), "Not for keeping");
    await expire();
    expect(stored()).not.toEqual([]);
    act(() => channel.onmessage?.({ data: "signout" }));
    expect(stored()).toEqual([]);
  });

  it("never shows them to a different person who signs in next", async () => {
    openActions(REVIEW);
    type(await noteField(), "Ann's words");
    await expire();
    nextMember = member("bob");
    await signIn();
    expect((await noteField()).value).toBe("");
    expect(JSON.stringify({ ...sessionStorage })).not.toContain("Ann's words");
  });

  it("keeps workspaces apart, since both can hold the same asset id", () => {
    openDrafts("ann", "org-one");
    const one = draftKey("note", "FUND", "position", "k");
    sessionStorage.setItem(one, JSON.stringify({ note: "one" }));
    openDrafts("ann", "org-two");
    expect(readDraft(draftKey("note", "FUND", "position", "k"))).toBeUndefined();
    openDrafts("ann", "org-one");
    expect(readDraft(draftKey("note", "FUND", "position", "k"))).toEqual({ note: "one" });
  });
});

describe("storage failures", () => {
  it.each(["refused", "missing"])("leaves the form and sign-out working when storage is %s", async (how) => {
    if (how === "missing") vi.stubGlobal("sessionStorage", undefined);
    else
      for (const method of ["getItem", "setItem", "removeItem"] as const)
        vi.spyOn(Storage.prototype, method).mockImplementation(() => {
          throw new DOMException("no", "QuotaExceededError");
        });
    openActions(REVIEW);
    type(await noteField(), "Typed anyway");
    expect((await noteField()).value).toBe("Typed anyway");
    await press("Resolve");
    await waitFor(() => expect(writes).toEqual(["PUT /assets/FUND/notes"]));
    await press("Sign out");
    await screen.findByLabelText("Email");
  });

  it("ignores a stored value it cannot read", () => {
    for (const bad of ["{", "null", "[]", "3", '{"note":4}']) {
      sessionStorage.setItem("concord.draft:x", bad);
      expect(readDraft("concord.draft:x")).toBeUndefined();
    }
    clearDrafts();
    expect(sessionStorage).toHaveLength(0);
  });
});
