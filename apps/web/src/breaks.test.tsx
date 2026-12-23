import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Break } from "./api";
import { BreakTable, ageTone, breakAgeDays } from "./breaks";

afterEach(() => {
  history.replaceState(null, "", "/");
});

const base: Break = {
  scope: "control",
  type: "UNINSTRUCTED_CONTROL",
  severity: "high",
  key: "UNINSTRUCTED_CONTROL:e1",
  fingerprint: "UNINSTRUCTED_CONTROL:e1",
  message: "On-chain freeze has no instruction behind it",
  address: null,
  ref: "I-1",
  noteScope: "controls",
  status: "open",
  note: null,
  noteAuthor: null,
  noteAt: null,
  noteStale: false,
};

describe("break table columns", () => {
  it("leaves out the First seen column when no break has a date, as on the controls tab", () => {
    render(<BreakTable assetId="a" breaks={[base]} onChange={() => {}} />);
    expect(screen.queryByText("First seen")).not.toBeInTheDocument();
    expect(screen.getAllByRole("columnheader")).toHaveLength(6);
  });

  it("shows First seen for position breaks, which carry the date", () => {
    const position: Break = {
      ...base,
      scope: "position",
      type: "SHORT",
      key: "SHORT:A",
      firstSeen: "2026-10-06T21:00:00Z",
    };
    render(<BreakTable assetId="a" breaks={[position]} onChange={() => {}} />);
    expect(screen.getByText("First seen")).toBeInTheDocument();
    expect(screen.getByText("2026-10-06")).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader")).toHaveLength(10);
  });
});

describe("breakAgeDays", () => {
  it.each([
    ["the same instant", "2026-10-06T21:00:00Z", "2026-10-06T21:00:00Z", 0],
    ["later the same day", "2026-10-06T00:00:00Z", "2026-10-06T23:59:59Z", 0],
    ["just past midnight UTC", "2026-10-06T23:59:59Z", "2026-10-07T00:00:00Z", 1],
    ["across a 30-day month", "2026-09-30T21:00:00Z", "2026-10-01T09:00:00Z", 1],
    ["across a 31-day month", "2026-10-30T21:00:00Z", "2026-11-02T21:00:00Z", 3],
    ["across February", "2026-02-28T12:00:00Z", "2026-03-01T12:00:00Z", 1],
    ["across a leap February", "2028-02-28T12:00:00Z", "2028-03-01T12:00:00Z", 2],
    ["across a year end", "2026-12-31T12:00:00Z", "2027-01-01T12:00:00Z", 1],
    ["an as-of before first seen", "2026-10-06T21:00:00Z", "2026-10-01T21:00:00Z", 0],
  ])("counts %s", (_, firstSeen, asOf, days) => {
    expect(breakAgeDays(firstSeen, asOf)).toBe(days);
  });

  it("has no age without both dates, or with one that cannot be read", () => {
    expect(breakAgeDays(undefined, "2026-10-06T21:00:00Z")).toBeNull();
    expect(breakAgeDays("2026-10-06T21:00:00Z", undefined)).toBeNull();
    expect(breakAgeDays("soon", "2026-10-06T21:00:00Z")).toBeNull();
  });
});

describe("ageTone", () => {
  it("changes at 3 and 7 days unless told otherwise", () => {
    expect([0, 2, 3, 6, 7, 30].map((d) => ageTone(d))).toEqual(["neutral", "neutral", "warn", "warn", "bad", "bad"]);
    expect([0, 1, 2].map((d) => ageTone(d, { warn: 1, bad: 2 }))).toEqual(["neutral", "warn", "bad"]);
  });
});

describe("break age in the table", () => {
  const seen = (ref: string, firstSeen?: string): Break => ({
    ...base,
    scope: "position",
    type: "SHORT",
    key: ref,
    ref,
    ...(firstSeen ? { firstSeen } : {}),
  });
  const breaks = [
    seen("MID", "2026-10-06T21:00:00Z"),
    seen("UNDATED"),
    seen("NEW", "2026-10-10T21:00:00Z"),
    seen("OLD", "2026-10-01T21:00:00Z"),
  ];
  const order = () => screen.getAllByText(/^(MID|UNDATED|NEW|OLD)$/).map((el) => el.textContent);

  it("shows and tints the age at the run's as-of time, whatever the viewer's clock says", () => {
    render(<BreakTable assetId="a" breaks={breaks} asOf="2026-10-10T22:00:00Z" onChange={() => {}} />);
    expect(screen.getAllByText(/^\d+d$/).map((el) => el.textContent)).toEqual(["4d", "0d", "9d"]);
    expect(screen.getByText("0d")).toHaveClass("text-muted");
    expect(screen.getByText("4d")).toHaveClass("text-warn");
    expect(screen.getByText("9d")).toHaveClass("text-bad");
  });

  it("takes other thresholds", () => {
    render(
      <BreakTable
        assetId="a"
        breaks={breaks}
        asOf="2026-10-10T22:00:00Z"
        ageThresholds={{ warn: 5, bad: 10 }}
        onChange={() => {}}
      />,
    );
    expect(screen.getByText("4d")).toHaveClass("text-muted");
    expect(screen.getByText("9d")).toHaveClass("text-warn");
  });

  it("sorts by age from the heading, oldest first, keeping undated breaks last", () => {
    render(<BreakTable assetId="a" breaks={breaks} asOf="2026-10-10T22:00:00Z" onChange={() => {}} />);
    const button = screen.getByRole("button", { name: /^First seen/ });
    const heading = button.closest("th");
    expect(order()).toEqual(["MID", "UNDATED", "NEW", "OLD"]);
    expect(heading).toHaveAttribute("aria-sort", "none");

    fireEvent.click(button);
    expect(order()).toEqual(["OLD", "MID", "NEW", "UNDATED"]);
    expect(heading).toHaveAttribute("aria-sort", "descending");

    fireEvent.click(button);
    expect(order()).toEqual(["NEW", "MID", "OLD", "UNDATED"]);
    expect(heading).toHaveAttribute("aria-sort", "ascending");
  });
});
