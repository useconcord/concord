import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Break } from "./api";
import { BreakTable } from "./breaks";
import { mockApi } from "./test/mockApi";

/**
 * One table serves four kinds of break, and which columns it shows depends on what is in the list:
 * position breaks compare Chain with Register, distribution breaks compare Expected with Observed,
 * and control breaks have no figures at all. The First seen column appears only when a break has a
 * date. The sign-off panel that opens under a row spans every visible column. The sign-off form itself
 * is tested in `breaks.test.tsx`; this file is about the table around it.
 */

vi.mock("./session", () => ({
  useMe: () => ({
    user: { id: "u1", email: "owner@example.com", name: "Owner", hasPassword: true, hasGoogle: false },
    org: { id: "org-1", name: "Test workspace" },
    role: "owner",
    orgs: [],
  }),
}));

const ADDR = "GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW";
const SHORT_ADDR = "GABCD…STUVW";
const TX = "0123456789abcdef0123456789abcdef";

const position: Break = {
  scope: "position",
  type: "QUANTITY_MISMATCH",
  severity: "high",
  key: "position:1",
  fingerprint: "fp-1",
  message: "The chain holds more than the register.",
  firstSeen: "2026-10-06T21:00:00Z",
  address: ADDR,
  chainUnits: "1500.5",
  registerUnits: "500",
  difference: "1000.5",
  noteScope: "position",
  status: "open",
  note: null,
  noteAuthor: null,
  noteAt: null,
  noteStale: false,
};

const distribution: Break = {
  ...position,
  scope: "distribution",
  type: "MISSING",
  key: "dist:1",
  fingerprint: "fp-d1",
  message: "The holder was not paid.",
  expected: "250",
  observed: "0",
  chainUnits: "999999",
  registerUnits: "888888",
  difference: "-250",
};

const control: Break = {
  scope: "control",
  type: "UNINSTRUCTED_CONTROL",
  severity: "high",
  key: "control:1",
  fingerprint: "fp-c1",
  message: "A freeze has no instruction behind it.",
  address: null,
  ref: "I-1",
  noteScope: "controls",
  status: "open",
  note: null,
  noteAuthor: null,
  noteAt: null,
  noteStale: false,
};

const without = <T extends object>(item: T, ...keys: Array<keyof T>): T => {
  const copy = { ...item };
  for (const key of keys) delete copy[key];
  return copy;
};
const another = (item: Break, n: number, over: Partial<Break> = {}): Break => ({
  ...item,
  key: `${item.key}-${n}`,
  fingerprint: `${item.fingerprint}-${n}`,
  ...over,
});

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  history.replaceState(null, "", "/");
});

const show = (breaks: Break[], onChange = () => {}) =>
  render(<BreakTable assetId="asset-1" breaks={breaks} onChange={onChange} />);
// The first column of every table is the row checkbox used for bulk sign-off.
const headers = () =>
  screen
    .getAllByRole("columnheader")
    .slice(1)
    .map((th) => th.textContent);
const cellsOf = (row: number) => within(bodyRows()[row]!).getAllByRole("cell").slice(1);
/** The body rows, one per break plus any sign-off row. */
const bodyRows = () => within(screen.getByRole("table").querySelector("tbody")!).getAllByRole("row");
const reviewButtons = () => screen.getAllByRole("button", { name: "Review" });

describe("column headers", () => {
  it("compares Chain with Register for position breaks", () => {
    show([position]);
    expect(headers()).toEqual(["Break", "Subject", "Chain", "Register", "Difference", "First seen", "Severity", "Status", ""]);
  });

  it("compares Expected with Observed for distribution breaks", () => {
    show([distribution]);
    expect(headers()).toEqual(["Break", "Subject", "Expected", "Observed", "Difference", "First seen", "Severity", "Status", ""]);
  });

  it("has no figure columns at all for control breaks", () => {
    show([control]);
    expect(headers()).toEqual(["Break", "Subject", "Severity", "Status", ""]);
  });

  it("leaves out First seen when no break in the list has a date", () => {
    show([without(position, "firstSeen")]);
    expect(headers()).toEqual(["Break", "Subject", "Chain", "Register", "Difference", "Severity", "Status", ""]);
  });

  it("puts First seen after the figures, or after Subject when there are none", () => {
    show([{ ...control, firstSeen: "2026-10-06T21:00:00Z" }]);
    expect(headers()).toEqual(["Break", "Subject", "First seen", "Severity", "Status", ""]);
  });

  it("shows First seen when only one of several breaks has a date", () => {
    show([without(position, "firstSeen"), another(position, 2)]);
    expect(headers()).toContain("First seen");
  });

  it("uses Expected and Observed as soon as one break in the list is a distribution break", () => {
    show([position, distribution]);
    expect(headers()).toEqual(["Break", "Subject", "Expected", "Observed", "Difference", "First seen", "Severity", "Status", ""]);
  });

  it("uses Chain and Register when control breaks are mixed with position breaks", () => {
    show([control, position]);
    expect(headers()).toEqual(["Break", "Subject", "Chain", "Register", "Difference", "First seen", "Severity", "Status", ""]);
  });

  it("gives the last, unnamed column to the Review button", () => {
    show([position]);
    expect(headers().at(-1)).toBe("");
    expect(reviewButtons()).toHaveLength(1);
  });

  it("renders no rows for an empty list", () => {
    show([]);
    expect(screen.queryAllByRole("button", { name: "Review" })).toHaveLength(0);
    expect(screen.getByRole("table").querySelector("tbody")?.children).toHaveLength(0);
  });
});

describe("figures", () => {
  it("shows chain, register and a signed difference for a position break", () => {
    show([position]);
    const row = bodyRows()[0]!;
    expect(within(row).getByText("1,500", { exact: false })).toBeInTheDocument();
    expect(row).toHaveTextContent("1,500.5");
    expect(row).toHaveTextContent("500");
    expect(row).toHaveTextContent("+1,000.5");
  });

  it("shows expected and observed, not the chain and register figures, for a distribution break", () => {
    show([distribution]);
    const row = bodyRows()[0]!;
    expect(row).toHaveTextContent("250");
    expect(row).toHaveTextContent("-250");
    expect(row).not.toHaveTextContent("999,999");
    expect(row).not.toHaveTextContent("888,888");
  });

  it("falls back to the chain and register figures when a distribution break has no expected or observed", () => {
    show([without(distribution, "expected", "observed")]);
    expect(bodyRows()[0]).toHaveTextContent("999,999");
    expect(bodyRows()[0]).toHaveTextContent("888,888");
  });

  it("says n/a for a figure the break does not have", () => {
    show([{ ...position, registerUnits: null }]);
    expect(within(bodyRows()[0]!).getByText("n/a")).toBeInTheDocument();
  });

  it("names the break by its label, and by its raw type when the type has no label", () => {
    show([position, another(position, 2, { type: "SOMETHING_NEW" })]);
    expect(screen.getByText("Quantity mismatch")).toBeInTheDocument();
    expect(screen.getByText("SOMETHING_NEW")).toBeInTheDocument();
  });

  it("shows the date of first sight without the time", () => {
    show([position]);
    expect(screen.getByText("2026-10-06")).toBeInTheDocument();
    expect(screen.queryByText(/21:00/)).not.toBeInTheDocument();
  });

  it("leaves the First seen cell empty for a break without a date when others have one", () => {
    show([without(position, "firstSeen"), another(position, 2)]);
    const cells = cellsOf(0);
    expect(cells[5]).toHaveTextContent("");
    expect(cellsOf(1)[5]).toHaveTextContent("2026-10-06");
  });
});

describe("subject", () => {
  const subjectOf = (item: Break) => {
    show([item]);
    return cellsOf(0)[1]!;
  };

  it("is the address, shortened, with the whole address one hover away", () => {
    const cell = subjectOf({ ...position, ref: "REF-9", holderIds: ["H-1"] });
    expect(within(cell).getByRole("button", { name: SHORT_ADDR })).toHaveAttribute("title", `${ADDR} (click to copy)`);
  });

  it("adds the holder ids and the reference under the address when there are any", () => {
    const cell = subjectOf({ ...position, ref: "REF-9", holderIds: ["H-1", "H-2"] });
    expect(cell).toHaveTextContent("H-1, H-2");
    expect(cell).toHaveTextContent("REF-9");
  });

  it("is the reference when there is no address", () => {
    const cell = subjectOf({ ...position, address: null, ref: "REF-9", holderIds: ["H-1"] });
    expect(cell).toHaveTextContent("REF-9");
    expect(cell).not.toHaveTextContent("H-1");
    expect(within(cell).queryByRole("button")).toBeNull();
  });

  it("is the holder ids, joined, when there is neither an address nor a reference", () => {
    const cell = subjectOf({ ...position, address: null, ref: null, holderIds: ["H-1", "H-2"] });
    expect(cell).toHaveTextContent("H-1, H-2");
    expect(cell).not.toHaveTextContent("Whole asset");
  });

  it("is Whole asset when the break names nothing", () => {
    const cell = subjectOf({ ...position, address: null, ref: null, holderIds: [] });
    expect(cell).toHaveTextContent("Whole asset");
  });

  it("is Whole asset when the break has no holder ids field at all", () => {
    const cell = subjectOf(without({ ...position, address: null, ref: null }, "holderIds"));
    expect(cell).toHaveTextContent("Whole asset");
  });

  it("links the first eight characters of the transaction under the subject", () => {
    const cell = subjectOf({ ...position, txHash: TX });
    const link = within(cell).getByRole("link", { name: TX.slice(0, 8) });
    expect(link).toHaveAttribute("title", TX);
    expect(link.getAttribute("href")).toMatch(new RegExp(`/tx/${TX}$`));
  });

  it("shows no transaction link when there is no hash", () => {
    const cell = subjectOf({ ...position, txHash: null });
    // The address has its own explorer link; none of the links may point at a transaction.
    const hrefs = within(cell)
      .queryAllByRole("link")
      .map((a) => a.getAttribute("href"));
    expect(hrefs.filter((href) => href?.includes("/tx/"))).toEqual([]);
  });
});

describe("expanding a row", () => {
  /** The cell the sign-off panel sits in: the only one with a colspan. */
  const panelCell = () => screen.getByRole("table").querySelector("td[colspan]") as HTMLTableCellElement;

  it("starts closed, with every row offering Review", () => {
    show([position, another(position, 2)]);
    expect(reviewButtons()).toHaveLength(2);
    for (const button of reviewButtons()) expect(button).toHaveAttribute("aria-expanded", "false");
    expect(panelCell()).toBeNull();
  });

  it("opens the sign-off panel under the row and turns its button into Close", async () => {
    show([position, another(position, 2, { message: "Second break." })]);
    await userEvent.click(reviewButtons()[0]!);

    const close = screen.getByRole("button", { name: "Close" });
    expect(close).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText(/^Note/)).toBeInTheDocument();
    // The panel is its own row, directly after the break it belongs to and before the next one.
    const rows = bodyRows();
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContainElement(close);
    expect(rows[1]).toContainElement(panelCell());
    expect(rows[1]).toHaveTextContent("The chain holds more than the register.");
    expect(rows[2]).toContainElement(reviewButtons()[0]!);
  });

  it("closes again when Close is pressed", async () => {
    show([position]);
    await userEvent.click(reviewButtons()[0]!);
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(panelCell()).toBeNull();
    expect(screen.queryByLabelText(/^Note/)).toBeNull();
    expect(reviewButtons()[0]).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps only one row open: opening a second closes the first", async () => {
    show([position, another(position, 2, { message: "Second break." })]);
    await userEvent.click(reviewButtons()[0]!);
    expect(panelCell()).toHaveTextContent("The chain holds more than the register.");

    // The first row's button now says Close, so the remaining Review button belongs to the second row.
    await userEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.getAllByRole("button", { name: "Close" })).toHaveLength(1);
    expect(screen.getAllByLabelText(/^Note/)).toHaveLength(1);
    expect(screen.getAllByRole("table")[0]!.querySelectorAll("td[colspan]")).toHaveLength(1);
    expect(panelCell()).toHaveTextContent("Second break.");
    expect(bodyRows()[0]).toContainElement(screen.getByRole("button", { name: "Review" }));
  });

  it("opens the panel for the row that was pressed, not the first one", async () => {
    show([position, another(position, 2, { message: "Second break." })]);
    await userEvent.click(reviewButtons()[1]!);
    expect(panelCell()).toHaveTextContent("Second break.");
    expect(bodyRows()[1]).toContainElement(screen.getByRole("button", { name: "Close" }));
  });

  describe("spans every visible column", () => {
    it("9 columns for position breaks with First seen", async () => {
      show([position]);
      await userEvent.click(reviewButtons()[0]!);
      expect(headers()).toHaveLength(9);
      expect(panelCell().colSpan).toBe(10);
    });

    it("8 columns for position breaks without First seen", async () => {
      show([without(position, "firstSeen")]);
      await userEvent.click(reviewButtons()[0]!);
      expect(headers()).toHaveLength(8);
      expect(panelCell().colSpan).toBe(9);
    });

    it("9 columns for distribution breaks", async () => {
      show([distribution]);
      await userEvent.click(reviewButtons()[0]!);
      expect(panelCell().colSpan).toBe(10);
    });

    it("6 columns for control breaks that have a date", async () => {
      show([{ ...control, firstSeen: "2026-10-06T21:00:00Z" }]);
      await userEvent.click(reviewButtons()[0]!);
      expect(headers()).toHaveLength(6);
      expect(panelCell().colSpan).toBe(7);
    });

    it("5 columns for control breaks without one", async () => {
      show([control]);
      await userEvent.click(reviewButtons()[0]!);
      expect(headers()).toHaveLength(5);
      expect(panelCell().colSpan).toBe(6);
    });

    it("the same number as the headers, whatever the mix", async () => {
      show([control, position]);
      await userEvent.click(reviewButtons()[0]!);
      expect(panelCell().colSpan).toBe(headers().length + 1);
    });
  });

  it("closes the panel and tells the page to reload after a sign-off is saved", async () => {
    const api = mockApi({ "PUT /assets/asset-1/notes": {}, "GET /assets/asset-1/events": [] });
    cleanup = api.cleanup;
    const onChange = vi.fn();
    show([position], onChange);
    await userEvent.click(reviewButtons()[0]!);
    await userEvent.type(screen.getByLabelText(/^Note/), "Checked with the transfer agent");
    await userEvent.click(screen.getByRole("button", { name: "Acknowledge" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(panelCell()).toBeNull();
    expect(reviewButtons()[0]).toHaveAttribute("aria-expanded", "false");
    const writes = api.calls.filter((c) => c.method !== "GET");
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      method: "PUT",
      path: "/assets/asset-1/notes",
      body: {
        scope: "position",
        key: "position:1",
        fingerprint: "fp-1",
        status: "acknowledged",
        note: "Checked with the transfer agent",
      },
    });
  });

  it("keeps the panel open and does not reload when the sign-off is refused for want of a note", async () => {
    cleanup = mockApi({ "GET /assets/asset-1/events": [] }).cleanup;
    const onChange = vi.fn();
    show([position], onChange);
    await userEvent.click(reviewButtons()[0]!);
    await userEvent.click(screen.getByRole("button", { name: "Resolve" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Write a note first");
    expect(panelCell()).not.toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("severity column, filtering, sorting, and URL query reflection (#793)", () => {
  const sampleBreaks: Break[] = [
    another(position, 1, {
      type: "QUANTITY_MISMATCH",
      severity: "low",
      status: "resolved",
      difference: "10",
      firstSeen: "2026-10-01T00:00:00Z",
    }),
    another(position, 2, {
      type: "MISSING_IN_REGISTER",
      severity: "high",
      status: "open",
      difference: "-5000",
      firstSeen: "2026-10-05T00:00:00Z",
    }),
    another(position, 3, {
      type: "QUANTITY_MISMATCH",
      severity: "medium",
      status: "open",
      difference: "250",
      firstSeen: "2026-10-03T00:00:00Z",
    }),
  ];

  it("renders a severity badge per row, combines type/status/severity filters with N of M count, and reflects in URL hash", async () => {
    history.replaceState(null, "", "/#/a/asset-1/reconciliation");
    show(sampleBreaks);

    expect(screen.getByText("3 of 3 breaks")).toBeInTheDocument();
    expect(within(bodyRows()[0]!).getByText("Low")).toBeInTheDocument();
    expect(within(bodyRows()[1]!).getByText("High")).toBeInTheDocument();
    expect(within(bodyRows()[2]!).getByText("Medium")).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText("Filter by type"), "QUANTITY_MISMATCH");
    expect(screen.getByText("2 of 3 breaks")).toBeInTheDocument();
    expect(location.hash).toContain("breakType=QUANTITY_MISMATCH");

    await userEvent.selectOptions(screen.getByLabelText("Filter by status"), "open");
    expect(screen.getByText("1 of 3 breaks")).toBeInTheDocument();
    expect(location.hash).toContain("breakStatus=open");

    await userEvent.selectOptions(screen.getByLabelText("Filter by severity"), "high");
    expect(screen.getByText("0 of 3 breaks")).toBeInTheDocument();
    expect(location.hash).toContain("breakSeverity=high");

    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByText("3 of 3 breaks")).toBeInTheDocument();
    expect(location.hash).toBe("#/a/asset-1/reconciliation");
  });

  it("keeps its filters apart from the positions filter's own status key", async () => {
    history.replaceState(null, "", "/#/a/asset-1/reconciliation?status=mismatch");
    show(sampleBreaks);

    await userEvent.selectOptions(screen.getByLabelText("Filter by status"), "open");
    expect(location.hash).toContain("status=mismatch");
    expect(location.hash).toContain("breakStatus=open");
    expect(screen.getByText("2 of 3 breaks")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(location.hash).toBe("#/a/asset-1/reconciliation?status=mismatch");
  });

  it("sorts by severity, difference magnitude, and first seen, and initializes filters from URL query", async () => {
    history.replaceState(null, "", "/#/a/asset-1/reconciliation");
    show(sampleBreaks);

    // Sort by severity descending: High -> Medium -> Low
    await userEvent.click(screen.getByRole("button", { name: /^Severity/ }));
    expect(within(bodyRows()[0]!).getByText("High")).toBeInTheDocument();
    expect(within(bodyRows()[1]!).getByText("Medium")).toBeInTheDocument();
    expect(within(bodyRows()[2]!).getByText("Low")).toBeInTheDocument();
    expect(location.hash).toContain("breakSort=severity");
    expect(location.hash).toContain("breakDir=desc");

    // Sort by difference magnitude descending: |-5000| -> |250| -> |10|
    await userEvent.click(screen.getByRole("button", { name: /^Difference/ }));
    expect(bodyRows()[0]).toHaveTextContent("-5,000");
    expect(bodyRows()[1]).toHaveTextContent("+250");
    expect(bodyRows()[2]).toHaveTextContent("+10");

    // Sort by age (First seen): descending (oldest first) -> ascending (newest first)
    await userEvent.click(screen.getByRole("button", { name: /^First seen/ }));
    expect(bodyRows()[0]).toHaveTextContent("2026-10-01");
    await userEvent.click(screen.getByRole("button", { name: /^First seen/ }));
    expect(bodyRows()[0]).toHaveTextContent("2026-10-05");
  });
});
