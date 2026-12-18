import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetSummary } from "./api";
import { AssetSettings } from "./App";

const apiMock = vi.fn();
let currentRole: "owner" | "member" = "owner";

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    api: (...args: unknown[]) => apiMock(...args),
  };
});

vi.mock("./session", () => ({
  useMe: () => ({
    user: { id: "u1", name: "Ann", email: "ann@alpha.test", hasPassword: true, hasGoogle: false },
    org: { id: "o1", name: "Alpha" },
    role: currentRole,
    orgs: [{ id: "o1", name: "Alpha", role: currentRole }],
  }),
}));

const ASSET: AssetSummary = {
  id: "FUND",
  network: "testnet",
  code: "FUND",
  name: "Alpha Fund",
  decimals: 7,
  state: "ready",
  startMode: "baseline",
  startLedger: 1,
  baselineLedger: 1,
  syncedLedger: 100,
  syncedAt: "2026-12-17T10:00:00Z",
  ignore: ["GAAA"],
  supply: "1000",
  holderCount: 5,
  eventCount: 10,
  incomplete: false,
  lastRun: null,
  openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
};

beforeEach(() => {
  apiMock.mockReset();
  currentRole = "owner";
  location.hash = "#/a/FUND/reconciliation";
});

afterEach(() => cleanup());

describe("AssetSettings", () => {
  it("saves trimmed name and ignore list split on commas and newlines", async () => {
    apiMock.mockResolvedValueOnce({});
    const onChange = vi.fn();
    const onClose = vi.fn();
    render(<AssetSettings asset={ASSET} onChange={onChange} onClose={onClose} />);

    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "  Renamed Fund  " } });
    fireEvent.change(screen.getByLabelText(/Addresses kept off the register/), {
      target: { value: " GAAA , GBBB \n GCCC " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(apiMock).toHaveBeenCalledWith("/assets/FUND", {
      method: "PATCH",
      body: { name: "Renamed Fund", ignore: ["GAAA", "GBBB", "GCCC"] },
    });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("shows error and keeps form open when PATCH fails", async () => {
    apiMock.mockRejectedValueOnce(new Error("Invalid address in ignore list"));
    const onChange = vi.fn();
    const onClose = vi.fn();
    render(<AssetSettings asset={ASSET} onChange={onChange} onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Invalid address in ignore list")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("prevents non-owners from stopping watching an asset", () => {
    currentRole = "member";
    render(<AssetSettings asset={ASSET} onChange={() => {}} onClose={() => {}} />);

    expect(screen.queryByRole("button", { name: /Stop watching/i })).toBeNull();
    expect(screen.getByText(/owner/i)).toBeTruthy();
  });

  it("requires owner confirmation before sending DELETE and redirects to #/", async () => {
    apiMock.mockResolvedValueOnce({});
    const onChange = vi.fn();
    render(<AssetSettings asset={ASSET} onChange={onChange} onClose={() => {}} />);

    // First click reveals confirmation without calling DELETE
    fireEvent.click(screen.getByRole("button", { name: /Stop watching/i }));
    expect(apiMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Delete FUND and its books/i })).toBeTruthy();

    // Keep it cancels without calling DELETE
    fireEvent.click(screen.getByRole("button", { name: /Keep it/i }));
    expect(apiMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Delete FUND and its books/i })).toBeNull();

    // Confirming sends DELETE and sets hash #/
    fireEvent.click(screen.getByRole("button", { name: /Stop watching/i }));
    fireEvent.click(screen.getByRole("button", { name: /Delete FUND and its books/i }));

    await waitFor(() => expect(apiMock).toHaveBeenCalledWith("/assets/FUND", { method: "DELETE" }));
    expect(location.hash).toBe("#/");
    expect(onChange).toHaveBeenCalled();
  });
});
