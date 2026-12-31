import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetSummary } from "../api";
import { Export } from "./Export";

const download = vi.hoisted(() => vi.fn<(path: string, fallbackName: string) => Promise<void>>());
vi.mock("../api", async (importActual) => ({ ...(await importActual<typeof import("../api")>()), download }));

const ASSET: AssetSummary = {
  id: "CASSET",
  network: "testnet",
  code: "FUND",
  name: "Alpha Fund",
  decimals: 7,
  state: "ready",
  startMode: "ledger",
  ignore: [],
  supply: "1000",
  holderCount: 5,
  eventCount: 10,
  incomplete: false,
  lastRun: null,
  openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
};

const pack = () => screen.getByRole("button", { name: "Download audit pack" });
/** The CSV button beside a section's title. */
const csv = (title: string) =>
  within(screen.getByText(title).closest("li")!).getByRole<HTMLButtonElement>("button", { name: "CSV" });
/** The download buttons. Publishing to Stellar is separate and stays available. */
const disabled = () =>
  screen
    .getAllByRole<HTMLButtonElement>("button")
    .filter((b) => b.textContent !== "Publish to Stellar")
    .map((b) => b.disabled);
const idle = () => waitFor(() => expect(disabled()).toEqual(Array(10).fill(false)));

/**
 * What a regulator receives depends on the address asked for, so paths are compared whole, as
 * strings: the order of the parameters is part of what is pinned.
 */
describe("Export tab", () => {
  beforeEach(() => {
    download.mockReset().mockResolvedValue(undefined);
    render(<Export asset={ASSET} />);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("asks for the audit pack", async () => {
    fireEvent.click(pack());
    await idle();
    expect(download.mock.calls).toEqual([["/assets/CASSET/export?download=1", "concord-FUND-audit.json"]]);
  });

  it.each([
    ["Holdings", "holdings"],
    ["Breaks", "breaks"],
    ["Controls log", "controls"],
    ["Ledger events", "events"],
    ["Positions", "positions"],
    ["Reconciliation runs", "runs"],
    ["Corporate actions", "actions"],
    ["Transaction journal", "journal"],
    ["Instructions", "instructions"],
  ])("asks for the %s CSV", async (title, section) => {
    fireEvent.click(csv(title));
    await idle();
    expect(download.mock.calls).toEqual([[`/assets/CASSET/export?section=${section}`, `concord-FUND-${section}.csv`]]);
  });

  describe("with a period, for a viewer in New York", () => {
    beforeEach(() => {
      vi.stubEnv("TZ", "America/New_York");
      // Minutes behind UTC in July. A runner that ignores TZ fails here, not for a confusing reason later.
      expect(new Date(2026, 6, 1).getTimezoneOffset(), "TZ did not take effect").toBe(240);
    });
    const FROM = "from=2026-10-01T04%3A00%3A00.000Z";
    const TO = "to=2026-10-07T01%3A00%3A00.000Z";
    const setFrom = () =>
      fireEvent.change(screen.getByLabelText(/^Period from/), { target: { value: "2026-10-01T00:00" } });
    const setTo = () =>
      fireEvent.change(screen.getByLabelText(/^Period to/), { target: { value: "2026-10-06T21:00" } });

    it("sends from, to and then the kind of file, whichever field was filled in first", async () => {
      setTo();
      setFrom();
      fireEvent.click(pack());
      await idle();
      fireEvent.click(csv("Holdings"));
      await idle();
      expect(download.mock.calls.map(([path]) => path)).toEqual([
        `/assets/CASSET/export?${FROM}&${TO}&download=1`,
        `/assets/CASSET/export?${FROM}&${TO}&section=holdings`,
      ]);
    });

    it("leaves out the end of the period that is empty", async () => {
      setFrom();
      fireEvent.click(csv("Breaks"));
      await idle();
      fireEvent.change(screen.getByLabelText(/^Period from/), { target: { value: "" } });
      setTo();
      fireEvent.click(csv("Breaks"));
      await idle();
      expect(download.mock.calls.map(([path]) => path)).toEqual([
        `/assets/CASSET/export?${FROM}&section=breaks`,
        `/assets/CASSET/export?${TO}&section=breaks`,
      ]);
    });
  });

  it.each([
    ["the audit pack", pack],
    ["a CSV", () => csv("Ledger events")],
  ])("disables every button while %s is on its way", async (_, button) => {
    let finish!: () => void;
    download.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    fireEvent.click(button());
    expect(disabled()).toEqual(Array(10).fill(true));
    finish();
    await idle();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows why a download failed, lets the viewer try again, and clears the alert once it works", async () => {
    download.mockRejectedValueOnce(new Error("The period ends before it starts"));
    fireEvent.click(csv("Holdings"));
    expect(await screen.findByRole("alert")).toHaveTextContent("The period ends before it starts");
    await idle();

    fireEvent.click(csv("Holdings"));
    await idle();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(download).toHaveBeenCalledTimes(2);
  });
});
