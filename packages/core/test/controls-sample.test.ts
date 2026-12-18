import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildControlsLog, parseInstructionsCsv, type AssetEvent } from "../src/index.js";
import { u } from "./fixtures.js";

/**
 * docs/controls-tab.md walks through docs/samples/instructions-sample.csv and prints the log it
 * produces. This keeps that walk-through true: if the matching rules change, this fails first.
 */
const csv = readFileSync(fileURLToPath(new URL("../../../docs/samples/instructions-sample.csv", import.meta.url)), "utf8");

let n = 0;
function control(kind: "set_authorized" | "clawback", closedAt: string, from: string, fields: { authorized?: boolean; amount?: bigint } = {}): AssetEvent {
  n++;
  return {
    id: `${100000 + n}-1`,
    assetId: "CASSET",
    kind,
    ledger: 5_000_000 + n,
    closedAt,
    txHash: `tx${n}`,
    from,
    amount: fields.amount ?? 0n,
    ...(fields.authorized !== undefined ? { authorized: fields.authorized } : {}),
  };
}

// In ledger order, as the chain delivers them: ids follow creation order.
const events = [
  control("set_authorized", "2026-11-10T12:00:00Z", "GEXAMPLE_CAROL", { authorized: true }),
  control("set_authorized", "2026-11-10T14:00:00Z", "GEXAMPLE_ALICE", { authorized: false }),
  control("clawback", "2026-11-14T11:00:00Z", "GEXAMPLE_ERIN", { amount: u(100) }),
  control("clawback", "2026-11-14T22:00:00Z", "GEXAMPLE_BOB", { amount: u(250) }),
  control("set_authorized", "2026-11-15T16:00:00Z", "GEXAMPLE_ALICE", { authorized: true }),
  control("set_authorized", "2026-11-16T10:00:00Z", "GEXAMPLE_FRANK", { authorized: false }),
];

describe("the sample instruction file in docs/controls-tab.md", () => {
  it("imports with no problem rows", () => {
    const { instructions, issues } = parseInstructionsCsv(csv);
    expect(issues).toEqual([]);
    expect(instructions.map((i) => i.ref)).toEqual([
      "CTL-101",
      "CTL-102",
      "CTL-103",
      "CTL-104",
      "CTL-105",
      "CTL-106",
      "CTL-107",
    ]);
  });

  it("produces the log, exceptions and figures the guide shows", () => {
    const { instructions } = parseInstructionsCsv(csv);
    const log = buildControlsLog(events, instructions, { asOf: "2026-11-20T12:00:00Z" });

    expect(log.records.map((r) => [r.type, r.account, r.instruction?.ref ?? null])).toEqual([
      ["authorize", "GEXAMPLE_CAROL", null],
      ["freeze", "GEXAMPLE_ALICE", "CTL-101"],
      ["clawback", "GEXAMPLE_ERIN", null],
      ["clawback", "GEXAMPLE_BOB", "CTL-102"],
      ["unfreeze", "GEXAMPLE_ALICE", "CTL-103"],
      ["freeze", "GEXAMPLE_FRANK", null],
    ]);
    expect(log.pending.map((i) => i.ref)).toEqual(["CTL-105"]);
    expect(log.unverifiable).toEqual([]);
    expect(log.breaks.map((b) => [b.type, b.severity, b.ref ?? null, b.address])).toEqual([
      ["UNINSTRUCTED_CONTROL", "high", null, "GEXAMPLE_CAROL"],
      ["UNINSTRUCTED_CONTROL", "high", null, "GEXAMPLE_ERIN"],
      ["LATE_INSTRUCTION", "high", "CTL-106", "GEXAMPLE_FRANK"],
      ["UNEXECUTED_INSTRUCTION", "medium", "CTL-104", "GEXAMPLE_CAROL"],
      ["INSTRUCTION_IN_FUTURE", "medium", "CTL-107", "GEXAMPLE_GRACE"],
    ]);
    expect(log.summary).toEqual({ controls: 6, instructed: 3, uninstructed: 3, unexecuted: 1, pending: 1 });
  });

  it("covers an action at exactly the moment of approval and exactly 72 hours after it, and no later", () => {
    const issued = "2026-11-10T09:00:00.000Z";
    const covered = (closedAt: string) => {
      const { instructions } = parseInstructionsCsv(`ref,type,account,issued_at\nX,freeze,GEXAMPLE_ZED,${issued}\n`);
      const log = buildControlsLog([control("set_authorized", closedAt, "GEXAMPLE_ZED", { authorized: false })], instructions, {
        asOf: "2026-11-30T00:00:00Z",
      });
      return log.records[0]?.instruction?.ref ?? null;
    };
    expect(covered("2026-11-10T08:59:59.999Z")).toBeNull();
    expect(covered(issued)).toBe("X");
    expect(covered("2026-11-13T09:00:00.000Z")).toBe("X");
    expect(covered("2026-11-13T09:00:00.001Z")).toBeNull();
  });

  it("does not cover a clawback of different units, but lets authorize and unfreeze stand in for each other", () => {
    const run = (type: string, units: string, event: AssetEvent) => {
      const { instructions } = parseInstructionsCsv(`ref,type,account,units,issued_at\nX,${type},GEXAMPLE_ZED,${units},2026-11-10T09:00:00Z\n`);
      return buildControlsLog([event], instructions, { asOf: "2026-11-12T00:00:00Z" }).records[0]?.instruction?.ref ?? null;
    };
    const claw = (amount: bigint) => control("clawback", "2026-11-10T10:00:00Z", "GEXAMPLE_ZED", { amount });
    expect(run("clawback", "250", claw(u(250)))).toBe("X");
    expect(run("clawback", "250", claw(u(251)))).toBeNull();
    // First sight of an account being authorised is an "authorize"; an unfreeze instruction still covers it.
    const lift = control("set_authorized", "2026-11-10T10:00:00Z", "GEXAMPLE_ZED", { authorized: true });
    expect(run("unfreeze", "", lift)).toBe("X");
    expect(run("authorize", "", lift)).toBe("X");
    expect(run("freeze", "", lift)).toBeNull();
  });

  it("covers only the account named in the instruction, and one action per instruction", () => {
    const { instructions } = parseInstructionsCsv("ref,type,account,issued_at\nX,freeze,GEXAMPLE_ZED,2026-11-10T09:00:00Z\n");
    const log = buildControlsLog(
      [
        control("set_authorized", "2026-11-10T10:00:00Z", "GEXAMPLE_OTHER", { authorized: false }),
        control("set_authorized", "2026-11-10T11:00:00Z", "GEXAMPLE_ZED", { authorized: false }),
        control("set_authorized", "2026-11-10T12:00:00Z", "GEXAMPLE_ZED", { authorized: true }),
        control("set_authorized", "2026-11-10T13:00:00Z", "GEXAMPLE_ZED", { authorized: false }),
      ],
      instructions,
      { asOf: "2026-11-30T00:00:00Z" },
    );
    expect(log.records.map((r) => r.instruction?.ref ?? null)).toEqual([null, "X", null, null]);
  });

  it("does not take an instruction issued more than the window after the action for a late approval", () => {
    const { instructions } = parseInstructionsCsv("ref,type,account,issued_at\nX,freeze,GEXAMPLE_ZED,2026-11-13T09:00:00.001Z\n");
    const log = buildControlsLog([control("set_authorized", "2026-11-10T09:00:00Z", "GEXAMPLE_ZED", { authorized: false })], instructions, {
      asOf: "2026-12-30T00:00:00Z",
    });
    expect(log.breaks.map((b) => b.type)).toEqual(["UNINSTRUCTED_CONTROL", "UNEXECUTED_INSTRUCTION"]);
  });

  it("keeps an instruction awaiting execution until the moment its window ends", () => {
    const { instructions } = parseInstructionsCsv("ref,type,account,issued_at\nX,freeze,GEXAMPLE_ZED,2026-11-10T09:00:00Z\n");
    const at = (asOf: string) => buildControlsLog([], instructions, { asOf });
    expect(at("2026-11-13T09:00:00.000Z").pending.map((i) => i.ref)).toEqual(["X"]);
    expect(at("2026-11-13T09:00:00.000Z").breaks).toEqual([]);
    expect(at("2026-11-13T09:00:00.001Z").pending).toEqual([]);
    expect(at("2026-11-13T09:00:00.001Z").breaks.map((b) => b.type)).toEqual(["UNEXECUTED_INSTRUCTION"]);
  });

  it("lists as unverifiable, not as never executed, an instruction whose window ended before the history begins", () => {
    const { instructions } = parseInstructionsCsv(
      "ref,type,account,issued_at\nOLD,freeze,GEXAMPLE_ZED,2026-11-01T09:00:00Z\nEDGE,freeze,GEXAMPLE_ZED,2026-11-08T09:00:00Z\n",
    );
    // OLD's window ended 2026-11-04; EDGE's ends 2026-11-11, after the history begins on 2026-11-10.
    const log = buildControlsLog([], instructions, { asOf: "2026-11-30T00:00:00Z", indexedFrom: "2026-11-10T00:00:00Z" });
    expect(log.unverifiable.map((i) => i.ref)).toEqual(["OLD"]);
    expect(log.breaks.map((b) => b.ref)).toEqual(["EDGE"]);
    // A window that ends exactly where the history begins reaches into it, so it is still checked.
    const exact = buildControlsLog([], instructions.slice(0, 1), { asOf: "2026-11-30T00:00:00Z", indexedFrom: "2026-11-04T09:00:00Z" });
    expect(exact.unverifiable).toEqual([]);
    expect(exact.breaks.map((b) => b.ref)).toEqual(["OLD"]);
    // Without a known start of history, nothing is skipped.
    const whole = buildControlsLog([], instructions, { asOf: "2026-11-30T00:00:00Z" });
    expect(whole.unverifiable).toEqual([]);
    expect(whole.breaks.map((b) => b.ref)).toEqual(["OLD", "EDGE"]);
  });

  it("does not take an instruction dated after the time the chain was read to for a late approval", () => {
    const { instructions } = parseInstructionsCsv("ref,type,account,issued_at\nX,freeze,GEXAMPLE_ZED,2026-11-11T09:00:00Z\n");
    const log = buildControlsLog([control("set_authorized", "2026-11-10T09:00:00Z", "GEXAMPLE_ZED", { authorized: false })], instructions, {
      asOf: "2026-11-10T12:00:00Z",
    });
    expect(log.breaks.map((b) => b.type)).toEqual(["UNINSTRUCTED_CONTROL", "INSTRUCTION_IN_FUTURE"]);
  });
});
