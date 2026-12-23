import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PagedTable, WINDOW_AFTER_ROWS } from "./ui";

const holders = (n: number) => Array.from({ length: n }, (_, i) => `holder-${i}`);
const table = (rows: string[]) => (
  <PagedTable label="Holders" rows={rows} rowKey={(r) => r} head={<th>Holder</th>} renderRow={(r) => <td>{r}</td>} />
);
const mounted = () => screen.queryAllByText(/^holder-\d+$/).length;

describe("PagedTable", () => {
  it("renders a short list whole, with no scroll box", () => {
    render(table(holders(WINDOW_AFTER_ROWS)));
    expect(mounted()).toBe(WINDOW_AFTER_ROWS);
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("keeps 10,000 holders out of the DOM apart from those in view", () => {
    render(table(holders(10_000)));
    expect(mounted()).toBeLessThan(40);
    expect(screen.getByText("holder-0")).toBeInTheDocument();
    expect(screen.getByText(/find-in-page cannot see the others/)).toBeInTheDocument();

    fireEvent.scroll(screen.getByRole("region", { name: "Holders" }), { target: { scrollTop: 44 * 5000 } });
    expect(screen.getByText("holder-5000")).toBeInTheDocument();
    expect(screen.queryByText("holder-0")).not.toBeInTheDocument();
    expect(mounted()).toBeLessThan(40);
  });

  it("still shows rows when the list shrinks while scrolled to the end", () => {
    const { rerender } = render(table(holders(10_000)));
    fireEvent.scroll(screen.getByRole("region"), { target: { scrollTop: 44 * 9990 } });
    rerender(table(holders(200)));
    expect(screen.getByText("holder-199")).toBeInTheDocument();
  });

  it("puts every row on the page while printing", () => {
    render(table(holders(500)));
    act(() => void window.dispatchEvent(new Event("beforeprint")));
    expect(mounted()).toBe(500);
    act(() => void window.dispatchEvent(new Event("afterprint")));
    expect(mounted()).toBeLessThan(40);
  });
});
