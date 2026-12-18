import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Break } from "./api";
import { BreakTable } from "./breaks";

const apiMock = vi.fn();

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    api: (...args: unknown[]) => apiMock(...args),
  };
});

vi.mock("./session", () => ({
  useMe: () => ({
    user: { id: "u1", name: "Ann Alpha", email: "ann@alpha.test", hasPassword: true, hasGoogle: false },
    org: { id: "o1", name: "Alpha Capital" },
    role: "owner",
    orgs: [{ id: "o1", name: "Alpha Capital", role: "owner" }],
  }),
}));

function makeBreak(overrides: Partial<Break> = {}): Break {
  return {
    scope: "position",
    type: "QUANTITY_MISMATCH",
    severity: "high",
    key: "pos:H1",
    fingerprint: "fp-12345",
    message: "Chain and register quantities differ.",
    noteScope: "position",
    status: "open",
    note: null,
    noteAuthor: null,
    noteAt: null,
    noteStale: false,
    ...overrides,
  };
}

beforeEach(() => apiMock.mockReset());
afterEach(() => cleanup());

describe("SignOff in BreakTable", () => {
  it("rejects empty and whitespace-only notes on Resolve without calling API and shows signed-as hint", async () => {
    render(<BreakTable assetId="FUND" breaks={[makeBreak()]} onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Review" }));

    expect(screen.getByText(/signed as Ann Alpha \(ann@alpha\.test\)/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
    expect(await screen.findByText(/Write a note first/)).toBeTruthy();
    expect(apiMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Note/), { target: { value: "   \n\t  " } });
    fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
    expect(await screen.findByText(/Write a note first/)).toBeTruthy();
    expect(apiMock).not.toHaveBeenCalled();
  });

  it("sends PUT /assets/:id/notes with fingerprint and status 'resolved' on Resolve", async () => {
    apiMock.mockResolvedValueOnce({});
    const onChange = vi.fn();
    render(<BreakTable assetId="FUND" breaks={[makeBreak()]} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Review" }));

    fireEvent.change(screen.getByLabelText(/Note/), { target: { value: "Verified with TA" } });
    fireEvent.click(screen.getByRole("button", { name: "Resolve" }));

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith("/assets/FUND/notes", {
        method: "PUT",
        body: {
          scope: "position",
          key: "pos:H1",
          fingerprint: "fp-12345",
          status: "resolved",
          note: "Verified with TA",
        },
      }),
    );
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("sends status 'acknowledged' on Acknowledge with a note", async () => {
    apiMock.mockResolvedValueOnce({});
    render(<BreakTable assetId="FUND" breaks={[makeBreak()]} onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Review" }));

    fireEvent.change(screen.getByLabelText(/Note/), { target: { value: "Investigating" } });
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge" }));

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith("/assets/FUND/notes", {
        method: "PUT",
        body: {
          scope: "position",
          key: "pos:H1",
          fingerprint: "fp-12345",
          status: "acknowledged",
          note: "Investigating",
        },
      }),
    );
  });

  it("allows reopening a resolved break without requiring a note", async () => {
    apiMock.mockResolvedValueOnce({});
    const resolved = makeBreak({ status: "resolved", note: "" });
    render(<BreakTable assetId="FUND" breaks={[resolved]} onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Review" }));

    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith("/assets/FUND/notes", {
        method: "PUT",
        body: {
          scope: "position",
          key: "pos:H1",
          fingerprint: "fp-12345",
          status: "open",
          note: "",
        },
      }),
    );
  });

  it("shows stale-note explanation and preserves the previous note text when noteStale is true", () => {
    const stale = makeBreak({ noteStale: true, note: "Earlier audit explanation" });
    render(<BreakTable assetId="FUND" breaks={[stale]} onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Review" }));

    expect(screen.getByText(/The figures changed after the last sign-off, so this break reopened/)).toBeTruthy();
    expect((screen.getByLabelText(/Note/) as HTMLTextAreaElement).value).toBe("Earlier audit explanation");
  });
});
