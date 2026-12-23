import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Addr,
  DEFAULT_EXPLORER_URL,
  ErrorBoundary,
  ExplorerContext,
  MAX_CSV_BYTES,
  NetworkContext,
  Tx,
  buildExplorerUrl,
  formatFileSize,
  muxedToBaseAccount,
  readFile,
  resetClientErrorReporting,
} from "./ui";

afterEach(() => {
  cleanup();
  resetClientErrorReporting();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});

describe("readFile", () => {
  it("rejects when no file is chosen", async () => {
    await expect(readFile(undefined)).rejects.toThrow("Choose a CSV file first");
  });

  it("rejects an 11 MB file immediately with a clear size message", async () => {
    const big = new File([new Uint8Array(11 * 1024 * 1024)], "huge.csv", { type: "text/csv" });
    expect(big.size).toBeGreaterThan(MAX_CSV_BYTES);
    await expect(readFile(big)).rejects.toThrow(/exceeds the 10 MB upload limit/);
  });

  it("flags an .xlsx file renamed to .csv via ZIP magic bytes", async () => {
    const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
    const fakeCsv = new File([zipBytes], "export.csv", { type: "text/csv" });
    await expect(readFile(fakeCsv)).rejects.toThrow(/Excel workbook or ZIP archive/);
  });

  it("reads a valid plain-text CSV file", async () => {
    const csv = new File(["holder_id,units\nH1,100\n"], "register.csv", { type: "text/csv" });
    expect(await readFile(csv)).toBe("holder_id,units\nH1,100\n");
  });

  it("formats file sizes cleanly", () => {
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2048)).toBe("2.0 KB");
    expect(formatFileSize(11 * 1024 * 1024)).toBe("11.0 MB");
  });
});

describe("configurable block explorer and muxed addresses", () => {
  const BASE_G = "GCXVXNHYK25UEUFIQVKZ7F7TRFAD6SAWPZVGENPM3MEG2CQPJR7JVDYA";
  const MUXED_M = "MCXVXNHYK25UEUFIQVKZ7F7TRFAD6SAWPZVGENPM3MEG2CQPJR7JUAAAAAAAOW6NCVMT4";
  const BAD_M = "MCXVXNHYK25UEUFIQVKZ7F7TRFAD6SAWPZVGENPM3MEG2CQPJR7JUAAAAAAAOW6NCVMT5";

  it("decodes valid SEP-23 muxed M addresses to their base G account and rejects invalid ones", () => {
    expect(muxedToBaseAccount(MUXED_M)).toBe(BASE_G);
    expect(muxedToBaseAccount(BAD_M)).toBeNull();
    expect(muxedToBaseAccount("not-an-address")).toBeNull();
  });

  it("uses stellar.expert by default for G addresses, muxed M addresses, and transactions", () => {
    expect(buildExplorerUrl(DEFAULT_EXPLORER_URL, "mainnet", "account", BASE_G)).toBe(
      `https://stellar.expert/explorer/public/account/${BASE_G}`,
    );

    render(
      <NetworkContext.Provider value="testnet">
        <Addr value={MUXED_M} />
        <Tx hash="abcdef1234567890" />
      </NetworkContext.Provider>,
    );

    const links = screen.getAllByRole("link");
    expect(links[0]).toHaveAttribute("href", `https://stellar.expert/explorer/testnet/account/${BASE_G}`);
    expect(links[1]).toHaveAttribute("href", "https://stellar.expert/explorer/testnet/tx/abcdef1234567890");
  });

  it("applies a custom explorer template to every address and tx link and degrades gracefully for invalid M addresses", () => {
    const custom = "https://scan.example.com/{network}/{kind}/{id}";
    render(
      <ExplorerContext.Provider value={custom}>
        <NetworkContext.Provider value="mainnet">
          <Addr value={BASE_G} />
          <Addr value={MUXED_M} />
          <Addr value={BAD_M} />
          <Tx hash="deadbeef00112233" />
        </NetworkContext.Provider>
      </ExplorerContext.Provider>,
    );

    const links = screen.getAllByRole("link");
    // BAD_M degrades gracefully with no link, so only BASE_G, MUXED_M (linked to BASE_G), and Tx render links.
    expect(links).toHaveLength(3);
    expect(links[0]).toHaveAttribute("href", `https://scan.example.com/public/account/${BASE_G}`);
    expect(links[1]).toHaveAttribute("href", `https://scan.example.com/public/account/${BASE_G}`);
    expect(links[2]).toHaveAttribute("href", "https://scan.example.com/public/tx/deadbeef00112233");
  });
});

describe("ErrorBoundary reporting and recovery", () => {
  it("reports only technical fields to /api/client-errors and recovers on Try again without reloading", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    history.replaceState(null, "", "/#/a/FUND/reconciliation?secret=dropme");
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    let shouldThrow = true;
    function Flaky() {
      if (shouldThrow) throw new Error("Render crash");
      return <div>Recovered view</div>;
    }

    render(
      <ErrorBoundary>
        <Flaky />
      </ErrorBoundary>,
    );

    expect(screen.getByText(/This screen stopped working: Render crash/)).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/client-errors");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("omit");
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["appVersion", "componentStack", "message", "route"]);
    expect(body.message).toBe("Render crash");
    expect(body.route).toBe("#/a/FUND/reconciliation");
    expect(String(body.componentStack)).toContain("Flaky");

    shouldThrow = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText("Recovered view")).toBeInTheDocument();
  });

  it("skips further error reports after /api/client-errors returns 404", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);

    function Crasher({ label }: { label: string }): never {
      throw new Error(label);
    }

    const first = render(
      <ErrorBoundary>
        <Crasher label="first" />
      </ErrorBoundary>,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    first.unmount();

    render(
      <ErrorBoundary>
        <Crasher label="second" />
      </ErrorBoundary>,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
