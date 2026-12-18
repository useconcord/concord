import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Break } from "./api";
import { BreakTable } from "./breaks";

vi.mock("./session", () => ({
  useMe: () => ({
    user: { id: "u1", name: "Ann Alpha", email: "ann@alpha.test", hasPassword: true, hasGoogle: false },
    org: { id: "o1", name: "Alpha Capital" },
    role: "owner",
    orgs: [{ id: "o1", name: "Alpha Capital", role: "owner" }],
  }),
}));

function sampleBreak(overrides: Partial<Break> = {}): Break {
  return {
    scope: "position",
    type: "QUANTITY_MISMATCH",
    severity: "high",
    key: "pos:HOLDER-1",
    fingerprint: "fp-current",
    message: "Chain and register quantities differ.",
    noteScope: "position",
    status: "open",
    note: "Reopened after latest import",
    noteAuthor: "Ann Alpha",
    noteAt: "2026-12-17T12:00:00Z",
    noteStale: false,
    ...overrides,
  };
}

afterEach(() => cleanup());

describe("BreakTable sign-off history", () => {
  it("renders a newest-first timeline with three entries and labels stale notes", () => {
    const item = sampleBreak({
      history: [
        {
          status: "acknowledged",
          note: "Initial review by ops",
          author: "Bob Beta",
          at: "2026-12-15T09:00:00Z",
          fingerprint: "fp-old",
        },
        {
          status: "resolved",
          note: "Resolved after register correction",
          author: "Ann Alpha",
          at: "2026-12-17T15:30:00Z",
          fingerprint: "fp-current",
        },
        {
          status: "open",
          note: "Reopened for audit check",
          author: "Cat Gamma",
          at: "2026-12-16T11:15:00Z",
          stale: true,
        },
      ],
    });

    render(<BreakTable assetId="FUND" breaks={[item]} onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Review" }));

    const historyRegion = screen.getByLabelText("Sign-off history");
    const items = within(historyRegion).getAllByRole("listitem");
    expect(items).toHaveLength(3);

    // Newest first: Dec 17 -> Dec 16 -> Dec 15
    expect(items[0]!.textContent).toContain("Resolved after register correction");
    expect(items[0]!.textContent).not.toContain("Written against older figures");

    expect(items[1]!.textContent).toContain("Reopened for audit check");
    expect(items[1]!.textContent).toContain("Written against older figures");

    expect(items[2]!.textContent).toContain("Initial review by ops");
    expect(items[2]!.textContent).toContain("Written against older figures");
  });

  it("hides the history timeline when history is absent", () => {
    const item = sampleBreak();
    render(<BreakTable assetId="FUND" breaks={[item]} onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Review" }));

    expect(screen.queryByLabelText("Sign-off history")).toBeNull();
  });
});
