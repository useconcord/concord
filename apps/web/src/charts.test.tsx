import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { RunSummary } from "./api";
import { RunTrends, TrendChart, type TrendPoint } from "./charts";
import { expectNoViolations } from "./test/axe";

const point = (id: number, value: string): TrendPoint => ({ id, asOf: `2026-01-0${id}T00:00:00.000Z`, value });

function run(id: number, day: number, openBreaks: number, supplyDifference: string, chainSupply = "100"): RunSummary {
  return {
    id,
    asOf: `2026-01-0${day}T00:00:00.000Z`,
    createdAt: "2026-02-01T00:00:00.000Z",
    status: openBreaks ? "breaks" : "clean",
    openBreaks,
    summary: {
      chainSupply,
      registerTotal: "100",
      supplyDifference,
      unmappedUnits: "0",
      grossDifference: "0",
      chainHolders: 1,
      registerHolders: 1,
      lines: 1,
      matchedLines: 1,
      breakCount: openBreaks,
    },
  };
}

// Newest first, as the server sends them. Run 3 was made last, but for the earliest register.
const runs = [run(3, 1, 4, "-7.5"), run(2, 3, 1, "0"), run(1, 2, 2, "2")];

/** The y of every point on the line. */
const heights = (container: HTMLElement) =>
  container
    .querySelector("polyline")!
    .getAttribute("points")!
    .split(" ")
    .map((p) => Number(p.split(",")[1]));

describe("RunTrends", () => {
  it("draws each figure in order of as-of time and describes it in words", () => {
    render(<RunTrends runs={runs} />);
    expect(screen.getByRole("img", { name: /^Open breaks by run/ })).toHaveAccessibleName(
      "Open breaks by run: 3 runs from 2026-01-01 00:00:00 UTC to 2026-01-03 00:00:00 UTC. " +
        "First 4, latest 1, lowest 1, highest 4.",
    );
    expect(screen.getByRole("img", { name: /^Supply difference by run/ })).toHaveAccessibleName(
      /First -7.5, latest 0, lowest -7.5, highest 2\.$/,
    );
    expect(screen.getByRole("img", { name: /^Units on chain by run/ })).toBeInTheDocument();
  });

  it("gives every chart a table of its values, newest first", async () => {
    const user = userEvent.setup();
    const { container } = render(<RunTrends runs={runs} />);
    for (const title of ["Open breaks by run", "Supply difference by run", "Units on chain by run"]) {
      await user.click(screen.getByRole("button", { name: `Show table: ${title}` }));
      expect(screen.getByRole("table", { name: `${title}, newest first` })).toBeInTheDocument();
    }
    const rows = within(screen.getByRole("table", { name: /^Supply difference/ })).getAllByRole("row");
    expect(rows.map((r) => r.textContent)).toEqual([
      "RunAs ofValue",
      "22026-01-03 00:00:00 UTC0",
      "12026-01-02 00:00:00 UTC+2",
      "32026-01-01 00:00:00 UTC-7.5",
    ]);
    await expectNoViolations(container);

    await user.click(screen.getByRole("button", { name: "Hide table: Supply difference by run" }));
    expect(screen.queryByRole("table", { name: /^Supply difference/ })).toBeNull();
  });

  it("renders with no runs", () => {
    render(<RunTrends runs={[]} />);
    expect(screen.getAllByText("No runs yet.")).toHaveLength(3);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("renders one run as a single mark", () => {
    const { container } = render(<RunTrends runs={[run(1, 1, 2, "-5")]} />);
    expect(screen.getAllByText("One run so far. A trend needs two.")).toHaveLength(3);
    expect(container.querySelectorAll("circle")).toHaveLength(3);
    expect(container.querySelector("polyline")).toBeNull();
    expect(container.innerHTML).not.toContain("NaN");
  });
});

describe("TrendChart", () => {
  it("puts larger values higher, with the zero line between gains and losses", () => {
    const { container } = render(<TrendChart title="T" zero points={[point(1, "-5"), point(2, "0"), point(3, "5")]} />);
    const [loss, none, gain] = heights(container) as [number, number, number];
    expect(gain).toBeLessThan(none);
    expect(none).toBeLessThan(loss);
    expect(Number(container.querySelector("line")!.getAttribute("y1"))).toBeCloseTo(none);
  });

  it.each([
    ["all zero", "0", true],
    ["all the same", "7", false],
  ])("draws a flat line when the values are %s", (_name, value, zero) => {
    const { container } = render(<TrendChart title="T" zero={zero} points={[point(1, value), point(2, value)]} />);
    const [a, b] = heights(container);
    expect(Number.isFinite(a)).toBe(true);
    expect(a).toBe(b);
  });

  it("shows a figure too long for a number exactly as it was sent", () => {
    render(<TrendChart title="T" points={[point(1, "1"), point(2, "9007199254740993.0000001")]} />);
    expect(screen.getByRole("img")).toHaveAccessibleName(/latest 9007199254740993\.0000001/);
    expect(screen.getAllByText("9,007,199,254,740,993", { exact: false }).length).toBeGreaterThan(0);
  });

  it("reads out the run under the pointer, and the latest again when it leaves", () => {
    render(<TrendChart title="T" points={[point(1, "10"), point(2, "20"), point(3, "30")]} />);
    const chart = screen.getByRole("img");
    chart.getBoundingClientRect = () => new DOMRect(0, 0, 240, 56);
    expect(screen.getByText("2026-01-03 00:00:00 UTC")).toBeInTheDocument();

    fireEvent.pointerMove(chart, { clientX: 5 });
    expect(screen.getByText("2026-01-01 00:00:00 UTC")).toBeInTheDocument();
    fireEvent.pointerMove(chart, { clientX: 125 });
    expect(screen.getByText("2026-01-02 00:00:00 UTC")).toBeInTheDocument();
    fireEvent.pointerLeave(chart);
    expect(screen.getByText("2026-01-03 00:00:00 UTC")).toBeInTheDocument();
  });

  it("takes its colours from the theme, never from a literal", () => {
    const { container } = render(<TrendChart title="T" zero points={[point(1, "1"), point(2, "2")]} />);
    const marks = [...container.querySelectorAll("svg *")];
    expect(marks.length).toBeGreaterThan(0);
    for (const mark of marks) {
      expect(mark.getAttribute("class")).toMatch(/\b(stroke|fill)-(accent|line-strong|bg)\b/);
      expect(mark.hasAttribute("stroke")).toBe(false);
      expect(mark.getAttribute("fill") ?? "none").toBe("none");
      expect(mark.hasAttribute("style")).toBe(false);
    }
  });
});
