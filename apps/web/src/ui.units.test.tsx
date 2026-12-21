import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  DisplayPrefsContext,
  LOCAL_TIME_HINT,
  Units,
  formatExactAmount,
  formatLocalTimeHint,
  setDisplayTimeZone,
  when,
} from "./ui";

function renderedUnits(value: string | null, signed = false) {
  const { container } = render(<Units value={value} signed={signed} />);
  const node = container.firstElementChild as HTMLElement;
  return node;
}

afterEach(() => {
  setDisplayTimeZone("utc");
});

describe("Units amount rendering", () => {
  it("groups integer digits and dims a preserved fractional tail", () => {
    const node = renderedUnits("1234567.8900000");
    expect(node.textContent).toBe("1,234,567.8900000");
    expect(node).not.toHaveClass("text-bad");
    expect(node.querySelector(".opacity-60")?.textContent).toBe(".8900000");
  });

  it("renders unsigned zero without a negative tone", () => {
    const node = renderedUnits("0");
    expect(node.textContent).toBe("0");
    expect(node).not.toHaveClass("text-bad");
  });

  it("keeps small fractions intact", () => {
    const node = renderedUnits("0.5");
    expect(node.textContent).toBe("0.5");
    expect(node).not.toHaveClass("text-bad");
    expect(node.querySelector(".opacity-60")?.textContent).toBe(".5");
  });

  it("shows a negative amount with bad tone when signed", () => {
    const node = renderedUnits("-1000", true);
    expect(node.textContent).toBe("-1,000");
    expect(node).toHaveClass("text-bad");
  });

  it("shows a positive signed amount with the existing bad tone", () => {
    const node = renderedUnits("5", true);
    expect(node.textContent).toBe("+5");
    expect(node).toHaveClass("text-bad");
  });

  it("does not sign or tone zero even when signed", () => {
    const node = renderedUnits("0", true);
    expect(node.textContent).toBe("0");
    expect(node).not.toHaveClass("text-bad");
  });

  it("renders null as an accessible muted placeholder", () => {
    const node = renderedUnits(null);
    expect(node.textContent).toBe("n/a");
    expect(node).toHaveClass("text-muted");
    expect(node).not.toHaveClass("text-bad");
  });

  it("groups 30-digit amounts without numeric precision loss", () => {
    const node = renderedUnits("123456789012345678901234567890");
    expect(node.textContent).toBe("123,456,789,012,345,678,901,234,567,890");
    expect(node).not.toHaveClass("text-bad");
  });

  it("formats large 7-decimal amounts with locale separators without precision loss when opted in", () => {
    const { container } = render(
      <DisplayPrefsContext.Provider value={{ timeZone: "utc", localeNumbers: true, locale: "de-DE" }}>
        <Units value="900719925474099312345.1234567" />
      </DisplayPrefsContext.Provider>,
    );
    expect(container.firstElementChild?.textContent).toBe("900.719.925.474.099.312.345,1234567");
    expect(formatExactAmount("1234567.0000001", { localeNumbers: true, locale: "en-IN" })).toEqual({
      sign: "",
      whole: "12,34,567",
      decimal: ".",
      frac: "0000001",
    });
  });
});

describe("time zone toggle and hint adaptation", () => {
  it("formats UTC by default, switches to local time live, and updates LOCAL_TIME_HINT", () => {
    const iso = "2026-12-19T12:34:56.000Z";
    expect(when(iso)).toBe("2026-12-19 12:34:56 UTC");
    expect(LOCAL_TIME_HINT).toContain("Tables show UTC.");
    expect(formatLocalTimeHint("utc")).toContain("Tables show UTC.");

    setDisplayTimeZone("local");
    const localOut = when(iso);
    expect(localOut).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} .+$/);
    expect(LOCAL_TIME_HINT).toContain("Tables show local time.");
    expect(formatLocalTimeHint("local")).toContain("Tables show local time.");
  });
});
