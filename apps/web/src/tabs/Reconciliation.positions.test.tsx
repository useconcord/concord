import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { AssetSummary, Run, RunLine } from "../api";
import { mockApi, type MockApi } from "../test/mockApi";
import { Reconciliation } from "./Reconciliation";

const ASSET = "ASSET-ONE";

const asset: AssetSummary = {
  id: ASSET,
  network: "testnet",
  code: "TSTA",
  name: "TSTA token",
  decimals: 7,
  state: "ready",
  startMode: "ledger",
  startLedger: 100,
  syncedLedger: 200,
  syncedAt: "2026-01-01T00:00:00.000Z",
  ignore: [],
  supply: "30000000",
  holderCount: 3,
  eventCount: 12,
  incomplete: false,
  lastRun: null,
  openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
};

function line(letter: string, holderIds: string[], matched: boolean): RunLine {
  return {
    address: `G${letter.repeat(55)}`,
    holderIds,
    chainUnits: "10000000",
    registerUnits: matched ? "10000000" : "9000000",
    difference: matched ? "0" : "1000000",
    chainStatus: null,
    registerStatus: null,
    matched,
  };
}

function run(lines: RunLine[]): Run {
  const matchedLines = lines.filter((l) => l.matched).length;
  return {
    id: 1,
    asOf: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-02T10:00:00.000Z",
    registerId: 10,
    registerSha256: "sha-10",
    chainLedger: 200,
    chainBehind: false,
    warnings: [],
    status: matchedLines === lines.length ? "clean" : "breaks",
    summary: {
      chainSupply: "30000000",
      registerTotal: "30000000",
      supplyDifference: "0",
      unmappedUnits: "0",
      grossDifference: "0",
      chainHolders: lines.length,
      registerHolders: lines.length,
      lines: lines.length,
      matchedLines,
      breakCount: 0,
    },
    lines,
    movement: null,
    // The Breaks section is separate from the lines: no break entries means "The books agree".
    breaks: [],
    openBreaks: 0,
  };
}

let mock: MockApi;

afterEach(() => {
  mock.cleanup();
});

/** The Reconciliation tab showing one run with the given lines, once it has loaded. */
async function mount(lines: RunLine[]) {
  const current = run(lines);
  mock = mockApi({
    [`GET /assets/${ASSET}/reconciliations`]: [
      { id: 1, asOf: current.asOf, createdAt: current.createdAt, status: current.status, openBreaks: 0, summary: current.summary },
    ],
    [`GET /assets/${ASSET}/registers`]: [],
    "GET /reconciliations/1": current,
  });
  render(<Reconciliation asset={asset} onChange={() => undefined} />);
  await screen.findByRole("heading", { name: "Positions" });
}

function positions() {
  return within(screen.getByRole("heading", { name: "Positions" }).closest("section") as HTMLElement);
}

/** Body rows of the positions table; the header row is not counted. */
function rows() {
  return positions().queryAllByRole("row").slice(1);
}

const toggle = () => screen.getByLabelText("Only unmatched");

describe("Reconciliation: positions table", () => {
  const mixed = () => [line("A", ["H-1", "H-2"], true), line("B", [], true), line("C", ["H-3"], false)];

  it("hides matched positions by default, so two matched and one unmatched line show one row", async () => {
    await mount(mixed());

    expect(toggle()).toBeChecked();
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent("H-3");
  });

  it("shows every position once Only unmatched is unchecked, and hides them again when it is checked", async () => {
    const user = userEvent.setup();
    await mount(mixed());

    await user.click(toggle());

    expect(toggle()).not.toBeChecked();
    expect(rows()).toHaveLength(3);

    await user.click(toggle());

    expect(toggle()).toBeChecked();
    expect(rows()).toHaveLength(1);
  });

  it("says there are no unmatched positions when every line matches, and still lists them when unchecked", async () => {
    const user = userEvent.setup();
    await mount([line("A", ["H-1"], true), line("B", ["H-2"], true)]);

    expect(positions().getByText("No unmatched positions.")).toBeInTheDocument();
    expect(rows()).toHaveLength(0);

    await user.click(toggle());

    expect(positions().queryByText("No unmatched positions.")).toBeNull();
    expect(rows()).toHaveLength(2);
  });

  it("shows The books agree in the Breaks section when the run has no breaks", async () => {
    await mount(mixed());

    const breaks = within(screen.getByRole("heading", { name: "Breaks" }).closest("section") as HTMLElement);
    expect(breaks.getByText("The books agree")).toBeInTheDocument();
  });

  it("joins register holder ids with commas and shows none when a position has no holder", async () => {
    const user = userEvent.setup();
    await mount(mixed());
    await user.click(toggle());
    await waitFor(() => expect(rows()).toHaveLength(3));

    const [joined, empty, single] = rows();
    expect(joined).toHaveTextContent("H-1, H-2");
    expect(within(empty as HTMLElement).getByText("none")).toBeInTheDocument();
    expect(single).toHaveTextContent("H-3");
    expect(single).not.toHaveTextContent("none");
  });
});
