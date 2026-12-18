import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Break } from "./api";
import { BreakTable } from "./breaks";

vi.mock("./session", () => ({
  useMe: () => ({ user: { id: "u1", name: "Ada", email: "ada@example.com" } }),
}));

const item: Break = {
  scope: "position",
  type: "QUANTITY_MISMATCH",
  severity: "high",
  key: "QUANTITY_MISMATCH:GA",
  fingerprint: "10|5",
  message: "On-chain balance differs from the register",
  address: "GA",
  noteScope: "recon",
  status: "open",
  note: null,
  noteAuthor: null,
  noteAt: null,
  noteStale: false,
} as Break;

describe("sign-off panel", () => {
  it("points to the guide on reviewing and signing off breaks, which opens in a new tab", async () => {
    render(<BreakTable assetId="a" breaks={[item]} onChange={() => {}} />);
    expect(screen.queryByRole("link", { name: /guide to reviewing and signing off breaks/i })).not.toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole("button", { name: "Review" }));

    const link = screen.getByRole("link", { name: "guide to reviewing and signing off breaks" });
    expect(link).toHaveAttribute("href", "https://github.com/useconcord/concord/blob/main/docs/reviewing-breaks.md");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noreferrer"));
  });
});
