import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetSummary } from "./api";
import { Reconciliation } from "./tabs/Reconciliation";
import { mockApi, type MockApi } from "./test/mockApi";
import { localToIso } from "./ui";

/**
 * localToIso turns the value of a datetime-local input, which the browser reads in the viewer's own
 * zone, into the instant the API gets. The expected strings below are literals per zone: a mistake here
 * moves the chain snapshot a register is compared with by hours.
 *
 * The zone is set per test with TZ. Node reads it again whenever it changes, and each test first checks
 * that the offset really is the zone's, so a runner that ignores TZ fails loudly instead of passing for
 * the wrong reason.
 */
const ZONES = {
  UTC: { name: "UTC", julyOffset: 0 },
  "New York": { name: "America/New_York", julyOffset: 240 },
  Kolkata: { name: "Asia/Kolkata", julyOffset: -330 },
} as const;

function useZone(zone: (typeof ZONES)[keyof typeof ZONES]) {
  vi.stubEnv("TZ", zone.name);
  // getTimezoneOffset is minutes behind UTC: 240 in New York in July, -330 in Kolkata all year.
  expect(new Date(2026, 6, 1, 12).getTimezoneOffset(), `TZ=${zone.name} did not take effect`).toBe(zone.julyOffset);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("localToIso in different time zones", () => {
  it("reads 21:00 on 6 October 2026 as UTC", () => {
    useZone(ZONES.UTC);
    expect(localToIso("2026-10-06T21:00")).toBe("2026-10-06T21:00:00.000Z");
  });

  it("reads the same wall clock in New York (UTC-4 in October) four hours later in UTC", () => {
    useZone(ZONES["New York"]);
    expect(localToIso("2026-10-06T21:00")).toBe("2026-10-07T01:00:00.000Z");
  });

  it("reads it in Kolkata (UTC+5:30, no daylight saving) five and a half hours earlier in UTC", () => {
    useZone(ZONES.Kolkata);
    expect(localToIso("2026-10-06T21:00")).toBe("2026-10-06T15:30:00.000Z");
  });

  it("keeps a winter wall clock on the winter offset (New York, UTC-5)", () => {
    useZone(ZONES["New York"]);
    expect(localToIso("2026-01-15T09:00")).toBe("2026-01-15T14:00:00.000Z");
  });

  it("accepts seconds as well as the minute precision the input gives", () => {
    useZone(ZONES["New York"]);
    expect(localToIso("2026-10-06T21:00:30")).toBe("2026-10-07T01:00:30.000Z");
  });

  it("does not move with the zone when the value names its own offset", () => {
    useZone(ZONES.Kolkata);
    expect(localToIso("2026-10-06T21:00:00Z")).toBe("2026-10-06T21:00:00.000Z");
  });
});

describe("localToIso around daylight saving changes (New York)", () => {
  beforeEach(() => useZone(ZONES["New York"]));

  it("puts the minute before the spring-forward gap on standard time", () => {
    expect(localToIso("2026-03-08T01:59")).toBe("2026-03-08T06:59:00.000Z");
  });

  it("reads a time inside the skipped hour (2:30 on 8 March 2026 never happened) on the standard offset", () => {
    // 02:30 at UTC-5 is 07:30Z, which is 03:30 on the wall clock afterwards. The input accepts the value;
    // the instant sent is half an hour past the end of the gap, not an error.
    expect(localToIso("2026-03-08T02:30")).toBe("2026-03-08T07:30:00.000Z");
  });

  it("puts the first minute after the gap on daylight time, the same instant as the end of the gap", () => {
    expect(localToIso("2026-03-08T03:00")).toBe("2026-03-08T07:00:00.000Z");
  });

  it("reads the repeated hour in autumn (1:30 on 1 November 2026 happens twice) as the first one, on daylight time", () => {
    // 01:30 at UTC-4 is 05:30Z. The second 01:30, at UTC-5 (06:30Z), cannot be chosen through this input.
    expect(localToIso("2026-11-01T01:30")).toBe("2026-11-01T05:30:00.000Z");
  });

  it("puts the minute before the repeated hour and the first minute after it on either side", () => {
    expect(localToIso("2026-11-01T00:59")).toBe("2026-11-01T04:59:00.000Z");
    expect(localToIso("2026-11-01T02:00")).toBe("2026-11-01T07:00:00.000Z");
  });

  it("is not affected by the changes in a zone without daylight saving (Kolkata)", () => {
    useZone(ZONES.Kolkata);
    expect(localToIso("2026-03-08T02:30")).toBe("2026-03-07T21:00:00.000Z");
    expect(localToIso("2026-11-01T01:30")).toBe("2026-10-31T20:00:00.000Z");
  });
});

describe("localToIso with a value that is not a date", () => {
  // Documented: a value the browser would never give throws a RangeError ("Invalid time value") rather
  // than returning a string. Callers only convert a non-empty input, so the throw is not reached today.
  it.each([["garbage"], [""], ["2026-13-45T25:61"], ["not-a-dateT21:00"]])("throws a RangeError for %j", (value) => {
    expect(() => localToIso(value)).toThrow(RangeError);
    expect(() => localToIso(value)).toThrow("Invalid time value");
  });
});

describe("the default 'Register as of' value round-trips through localToIso", () => {
  const asset: AssetSummary = {
    id: "ASSET-ONE",
    network: "testnet",
    code: "TSTA",
    name: "TSTA token",
    decimals: 7,
    state: "ready",
    startMode: "ledger",
    syncedLedger: 200,
    ignore: [],
    supply: "10000000",
    holderCount: 3,
    eventCount: 12,
    incomplete: false,
    lastRun: null,
    openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
  };
  let mock: MockApi;

  beforeEach(() => {
    mock = mockApi({ "GET /assets/ASSET-ONE/reconciliations": [], "GET /assets/ASSET-ONE/registers": [] });
  });

  afterEach(() => {
    mock.cleanup();
    vi.useRealTimers();
  });

  /** The value the import form starts with when the clock reads `now`, with only Date faked. */
  async function defaultAsOf(now: string): Promise<string> {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(now));
    render(<Reconciliation asset={asset} onChange={() => undefined} />);
    return ((await screen.findByLabelText(/Register as of/)) as HTMLInputElement).value;
  }

  it.each([
    ["UTC", ZONES.UTC, "2026-10-06T21:00:30.000Z", "2026-10-06T21:00"],
    ["New York", ZONES["New York"], "2026-10-07T01:00:30.000Z", "2026-10-06T21:00"],
    ["Kolkata", ZONES.Kolkata, "2026-10-06T15:30:30.000Z", "2026-10-06T21:00"],
  ])(
    "in %s the form starts at the local minute and converts back to within a minute of now",
    async (_name, zone, now, local) => {
      useZone(zone);
      const value = await defaultAsOf(now);
      expect(value).toBe(local);
      const drift = new Date(now).getTime() - new Date(localToIso(value)).getTime();
      expect(drift).toBeGreaterThanOrEqual(0);
      expect(drift).toBeLessThan(60_000);
    },
  );

  it("is an hour early during the second pass through the repeated autumn hour (a known limit of the input)", async () => {
    useZone(ZONES["New York"]);
    // 06:30Z on 1 November 2026 is 01:30 EST, the second 01:30 of the day. The input shows 01:30, which
    // localToIso reads as the first one, 05:30Z.
    const now = "2026-11-01T06:30:10.000Z";
    const value = await defaultAsOf(now);
    expect(value).toBe("2026-11-01T01:30");
    const drift = new Date(now).getTime() - new Date(localToIso(value)).getTime();
    expect(drift).toBe(60 * 60_000 + 10_000); // an hour, plus the 10 seconds past the minute
  });
});
