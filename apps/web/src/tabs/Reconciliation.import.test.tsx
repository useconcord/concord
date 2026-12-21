import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetSummary, Run, RunSummary } from "../api";
import { mockApi, type MockApi } from "../test/mockApi";
import { Reconciliation } from "./Reconciliation";

/**
 * Importing a register is the core workflow: choose the export, say when it was taken, and
 * Concord reconciles it against the chain. The form posts the file's text, the as-of time as a UTC
 * instant and the file's name, then shows the run it made. The as-of input is in the viewer's own
 * time zone, so the conversions are checked in several zones, not only UTC.
 */

const asset: AssetSummary = {
  id: "ast_1",
  network: "mainnet",
  code: "BENJI",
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
};

const run = (id: number, sha: string): Run => ({
  id,
  asOf: "2026-03-01T00:00:00.000Z",
  createdAt: "2026-03-01T00:00:05.000Z",
  registerId: id,
  registerSha256: sha,
  chainLedger: 100,
  chainBehind: false,
  warnings: [],
  status: "clean",
  summary: {
    chainSupply: "1000",
    registerTotal: "1000",
    supplyDifference: "0",
    unmappedUnits: "0",
    grossDifference: "0",
    chainHolders: 3,
    registerHolders: 3,
    lines: 3,
    matchedLines: 3,
    breakCount: 0,
  },
  lines: [],
  movement: null,
  breaks: [],
  openBreaks: 0,
});

const summary = (id: number): RunSummary => ({
  id,
  asOf: "2026-03-01T00:00:00.000Z",
  createdAt: "2026-03-01T00:00:05.000Z",
  status: "clean",
  openBreaks: 0,
  summary: run(id, "").summary,
});

const SHA_OLD = "a".repeat(64);
const SHA_NEW = "b".repeat(64);
const CSV = "holder_id,units\nH-1,600\nH-2,400\n";

let mock: MockApi;
let runs: RunSummary[];
let onChange: ReturnType<typeof vi.fn<() => void>>;
let postHandler: (body: unknown) => unknown;
const posts = () => mock.calls.filter((c) => c.method === "POST");
const gets = (path: string) => mock.calls.filter((c) => c.method === "GET" && c.path === path);

// jsdom's Blob has no text(), which the page uses to read the chosen file; browsers do. This reads the
// file's real bytes through FileReader, the way jsdom does support, and is removed again afterwards.
const hadText = "text" in Blob.prototype;
beforeAll(() => {
  if (hadText) return;
  Object.defineProperty(Blob.prototype, "text", {
    configurable: true,
    writable: true,
    value(this: Blob) {
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(this);
      });
    },
  });
});
afterAll(() => {
  if (!hadText) delete (Blob.prototype as { text?: unknown }).text;
});

beforeEach(() => {
  runs = [];
  onChange = vi.fn<() => void>();
  // By default a good import makes run 7, which then heads the list's second place (the older run, 6, is first).
  postHandler = () => ({ run: run(7, SHA_NEW) });
  mock = mockApi({
    "GET /assets/ast_1/reconciliations": () => runs,
    "GET /assets/ast_1/registers": () => [],
    "GET /reconciliations/6": () => run(6, SHA_OLD),
    "GET /reconciliations/7": () => run(7, SHA_NEW),
    "POST /assets/ast_1/registers": (body: unknown) => {
      const out = postHandler(body);
      if ((out as { run?: Run }).run) runs = [summary(6), summary(7)];
      return out;
    },
  });
});

afterEach(() => {
  mock.cleanup();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** The empty tab, which has the import form open. */
async function mountEmpty() {
  const user = userEvent.setup();
  render(<Reconciliation asset={asset} onChange={onChange} />);
  await screen.findByText("No register imported yet");
  return user;
}

const fileInput = () => screen.getByLabelText(/^Register export/) as HTMLInputElement;
const asOfInput = () => screen.getByLabelText(/^Register as of/) as HTMLInputElement;
const importButton = () => screen.getByRole("button", { name: /^(Import and reconcile|Reconciling)$/ });
const csvFile = (name = "register.csv", text = CSV) => new File([text], name, { type: "text/csv" });

function setAsOf(value: string) {
  fireEvent.change(asOfInput(), { target: { value } });
}

describe("importing a register: what is sent", () => {
  it("posts the file's text, the as-of time as UTC and the file's name", async () => {
    vi.stubEnv("TZ", "UTC");
    const user = await mountEmpty();

    await user.upload(fileInput(), csvFile("transfer-agent-2026-03-10.csv"));
    setAsOf("2026-03-10T14:30");
    await user.click(importButton());

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]?.path).toBe("/assets/ast_1/registers");
    expect(posts()[0]?.body).toEqual({
      csv: CSV,
      asOf: "2026-03-10T14:30:00.000Z",
      source: "transfer-agent-2026-03-10.csv",
    });
  });

  it.each([
    ["America/New_York", "2026-01-15T09:00", "2026-01-15T14:00:00.000Z", "winter, five hours behind"],
    ["America/New_York", "2026-07-15T09:00", "2026-07-15T13:00:00.000Z", "summer time, four hours behind"],
    ["Asia/Kolkata", "2026-03-10T14:30", "2026-03-10T09:00:00.000Z", "five and a half hours ahead"],
    ["Pacific/Auckland", "2026-03-10T08:15", "2026-03-09T19:15:00.000Z", "ahead, so the UTC date is the day before"],
  ])("reads the as-of input in %s: %s is %s (%s)", async (zone, typed, sent) => {
    vi.stubEnv("TZ", zone);
    const user = await mountEmpty();

    await user.upload(fileInput(), csvFile());
    setAsOf(typed);
    await user.click(importButton());

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect((posts()[0]?.body as { asOf: string }).asOf).toBe(sent);
  });

  it("starts the as-of input at the current local time, to the minute", async () => {
    vi.stubEnv("TZ", "Asia/Kolkata");
    // Only the clock is faked, so promises and the rest of the page run as usual.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-18T10:20:45.000Z") });
    const user = await mountEmpty();

    expect(asOfInput().value).toBe("2026-12-18T15:50");

    await user.upload(fileInput(), csvFile());
    await user.click(importButton());
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect((posts()[0]?.body as { asOf: string }).asOf).toBe("2026-12-18T10:20:00.000Z");
  });

  it("sends the file's name as it is, spaces and accents included", async () => {
    vi.stubEnv("TZ", "UTC");
    const user = await mountEmpty();

    await user.upload(fileInput(), csvFile("Registre des porteurs – mars.csv"));
    setAsOf("2026-03-10T14:30");
    await user.click(importButton());

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect((posts()[0]?.body as { source: string }).source).toBe("Registre des porteurs – mars.csv");
  });

  it("sends the text of the file chosen last", async () => {
    vi.stubEnv("TZ", "UTC");
    const user = await mountEmpty();

    await user.upload(fileInput(), csvFile("first.csv", "holder_id,units\nH-9,1\n"));
    await user.upload(fileInput(), csvFile("second.csv", CSV));
    setAsOf("2026-03-10T14:30");
    await user.click(importButton());

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]?.body).toMatchObject({ csv: CSV, source: "second.csv" });
  });

  it("sends nothing when the as-of time is cleared", async () => {
    const user = await mountEmpty();

    await user.upload(fileInput(), csvFile());
    setAsOf("");
    await user.click(importButton());

    // The browser stops it before the page's own code runs: the input is required, and no
    // "Invalid time value" error is shown in its place.
    expect(asOfInput()).toBeRequired();
    expect(asOfInput()).toBeInvalid();
    await Promise.resolve();
    expect(posts()).toHaveLength(0);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("importing a register: no file", () => {
  it("says to choose a CSV file first, and sends nothing", async () => {
    const user = await mountEmpty();
    const before = mock.calls.length;

    await user.click(importButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a CSV file first");
    expect(posts()).toHaveLength(0);
    expect(mock.calls).toHaveLength(before);
    expect(onChange).not.toHaveBeenCalled();
    expect(importButton()).toHaveTextContent("Import and reconcile");
    expect(importButton()).toBeEnabled();
  });

  it("clears the note once a file is chosen and the import is tried again", async () => {
    vi.stubEnv("TZ", "UTC");
    const user = await mountEmpty();
    await user.click(importButton());
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    await user.upload(fileInput(), csvFile());
    await user.click(importButton());

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(screen.queryByText("Choose a CSV file first")).toBeNull();
  });
});

describe("importing a register: a good import", () => {
  it("selects the run it made, not the first one in the list", async () => {
    vi.stubEnv("TZ", "UTC");
    const user = await mountEmpty();
    expect(gets("/reconciliations/6")).toHaveLength(0);

    await user.upload(fileInput(), csvFile());
    setAsOf("2026-03-10T14:30");
    await user.click(importButton());

    // The list now holds runs 6 and 7; the new one, 7, is the one on show.
    await waitFor(() => expect(gets("/reconciliations/7")).toHaveLength(1));
    expect(gets("/reconciliations/6")).toHaveLength(0);
    expect(await screen.findByText(`Register file sha256 ${SHA_NEW}`)).toBeInTheDocument();
    expect(screen.queryByText(`Register file sha256 ${SHA_OLD}`)).toBeNull();
    expect((screen.getByLabelText("Reconciliation") as HTMLSelectElement).value).toBe("7");
  });

  it("tells the rest of the page once, so its figures refresh", async () => {
    vi.stubEnv("TZ", "UTC");
    const user = await mountEmpty();

    await user.upload(fileInput(), csvFile());
    setAsOf("2026-03-10T14:30");
    await user.click(importButton());

    await screen.findByText(`Register file sha256 ${SHA_NEW}`);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("asks the server for the list again, and swaps the form for the run", async () => {
    vi.stubEnv("TZ", "UTC");
    const user = await mountEmpty();
    expect(gets("/assets/ast_1/reconciliations")).toHaveLength(1);

    await user.upload(fileInput(), csvFile());
    setAsOf("2026-03-10T14:30");
    await user.click(importButton());

    await screen.findByText(`Register file sha256 ${SHA_NEW}`);
    expect(gets("/assets/ast_1/reconciliations")).toHaveLength(2);
    expect(screen.queryByText("No register imported yet")).toBeNull();
    expect(screen.queryByLabelText(/^Register export/)).toBeNull();
  });

  it("falls back to the first run when the server made none", async () => {
    vi.stubEnv("TZ", "UTC");
    postHandler = () => {
      runs = [summary(6)];
      return { run: null };
    };
    const user = await mountEmpty();

    await user.upload(fileInput(), csvFile());
    setAsOf("2026-03-10T14:30");
    await user.click(importButton());

    expect(await screen.findByText(`Register file sha256 ${SHA_OLD}`)).toBeInTheDocument();
    expect(gets("/reconciliations/7")).toHaveLength(0);
  });

  it("closes the form after an import made from a tab that already has runs", async () => {
    vi.stubEnv("TZ", "UTC");
    runs = [summary(6)];
    const user = userEvent.setup();
    render(<Reconciliation asset={asset} onChange={onChange} />);
    await screen.findByText(`Register file sha256 ${SHA_OLD}`);
    expect(screen.queryByLabelText(/^Register export/)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Import register" }));
    expect(screen.getByRole("button", { name: "Close import" })).toBeInTheDocument();
    await user.upload(fileInput(), csvFile());
    setAsOf("2026-03-10T14:30");
    await user.click(importButton());

    await screen.findByText(`Register file sha256 ${SHA_NEW}`);
    expect(screen.queryByLabelText(/^Register export/)).toBeNull();
    expect(screen.getByRole("button", { name: "Import register" })).toBeInTheDocument();
  });
});

describe("importing a register: while it runs", () => {
  it("reads 'Reconciling' and cannot be pressed again, until the answer comes", async () => {
    vi.stubEnv("TZ", "UTC");
    let finish: (value: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    mock.cleanup();
    mock = mockApi({
      "GET /assets/ast_1/reconciliations": () => runs,
      "GET /assets/ast_1/registers": () => [],
      "GET /reconciliations/7": () => run(7, SHA_NEW),
      "POST /assets/ast_1/registers": async () => {
        await pending;
        runs = [summary(7)];
        return { run: run(7, SHA_NEW) };
      },
    });
    const user = await mountEmpty();

    await user.upload(fileInput(), csvFile());
    setAsOf("2026-03-10T14:30");
    expect(importButton()).toHaveTextContent("Import and reconcile");
    await user.click(importButton());

    await waitFor(() => expect(importButton()).toHaveTextContent("Reconciling"));
    expect(importButton()).toBeDisabled();
    expect(importButton()).toHaveAttribute("aria-busy", "true");
    // A second press while it is busy does nothing.
    await user.click(importButton());
    expect(posts()).toHaveLength(1);

    finish(undefined);
    await screen.findByText(`Register file sha256 ${SHA_NEW}`);
    expect(posts()).toHaveLength(1);
  });
});

describe("importing a register: when the server says no", () => {
  beforeEach(() => {
    vi.stubEnv("TZ", "UTC");
    postHandler = () => {
      throw new Error("line 3: units must be a number");
    };
  });

  const refuse = () => {
    mock.cleanup();
    mock = mockApi({
      "GET /assets/ast_1/reconciliations": () => runs,
      "GET /assets/ast_1/registers": () => [],
      "POST /assets/ast_1/registers": { handler: () => ({ error: "line 3: units must be a number" }), status: 400 },
    });
  };

  it("shows the server's reason and leaves the form as it was", async () => {
    refuse();
    const user = await mountEmpty();
    await user.upload(fileInput(), csvFile("bad.csv"));
    setAsOf("2026-03-10T14:30");
    await user.click(importButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("line 3: units must be a number");
    expect(importButton()).toHaveTextContent("Import and reconcile");
    expect(importButton()).toBeEnabled();
    expect(asOfInput().value).toBe("2026-03-10T14:30");
    expect(fileInput().files?.[0]?.name).toBe("bad.csv");
    expect(screen.getByText("No register imported yet")).toBeInTheDocument();
  });

  it("does not refresh the page or ask for a run", async () => {
    refuse();
    const user = await mountEmpty();
    await user.upload(fileInput(), csvFile("bad.csv"));
    setAsOf("2026-03-10T14:30");
    await user.click(importButton());
    await screen.findByRole("alert");

    expect(onChange).not.toHaveBeenCalled();
    expect(mock.calls.filter((c) => c.path.startsWith("/reconciliations/"))).toHaveLength(0);
    expect(gets("/assets/ast_1/reconciliations")).toHaveLength(1);
  });

  it("takes the note away when the import is tried again and works", async () => {
    refuse();
    const user = await mountEmpty();
    await user.upload(fileInput(), csvFile("bad.csv"));
    setAsOf("2026-03-10T14:30");
    await user.click(importButton());
    await screen.findByRole("alert");

    mock.cleanup();
    mock = mockApi({
      "GET /assets/ast_1/reconciliations": () => runs,
      "GET /assets/ast_1/registers": () => [],
      "GET /reconciliations/7": () => run(7, SHA_NEW),
      "POST /assets/ast_1/registers": () => {
        runs = [summary(7)];
        return { run: run(7, SHA_NEW) };
      },
    });
    await user.upload(fileInput(), csvFile("good.csv"));
    await user.click(importButton());

    expect(await screen.findByText(`Register file sha256 ${SHA_NEW}`)).toBeInTheDocument();
    expect(within(document.body).queryByText("line 3: units must be a number")).toBeNull();
  });
});
