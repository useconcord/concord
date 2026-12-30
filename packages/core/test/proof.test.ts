import { describe, expect, it } from "vitest";
import { packLines, proofLinesXdr } from "../src/index.js";

// The all-zero account key, and a contract key that is zero but for its last byte.
const ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const CONTRACT = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const zeros = (n: number) => "00".repeat(n);

describe("register proof lines", () => {
  it("writes an XDR map of address to i128, accounts before contracts", () => {
    expect(hex(proofLinesXdr([{ account: CONTRACT, units: -1n }, { account: ACCOUNT, units: 258n }]))).toBe(
      ["00000011", "00000001", "00000002"].join("") +
        ["00000012", "00000000", "00000000", zeros(32), "0000000a", zeros(14), "0102"].join("") +
        ["00000012", "00000001", zeros(31), "01", "0000000a", "ff".repeat(16)].join(""),
    );
  });

  it("refuses a mistyped address, one listed twice, and units an i128 cannot hold", () => {
    expect(() => proofLinesXdr([{ account: `${ACCOUNT.slice(0, -1)}G`, units: 1n }])).toThrow(/not a Stellar account/);
    expect(() => proofLinesXdr([{ account: "H1", units: 1n }])).toThrow(/not a Stellar account/);
    const line = { account: ACCOUNT, units: 1n };
    expect(() => proofLinesXdr([line, line])).toThrow(/appears twice/);
    expect(() => proofLinesXdr([{ ...line, units: 2n ** 127n }])).toThrow(/out of range/);
  });

  it("takes the lines of a pack's newest run, leaving out holders only the chain knows", () => {
    const line = (address: string, holderIds: string[], registerUnits: string) => ({ address, holderIds, registerUnits });
    const pack = {
      asset: { decimals: 2 },
      reconciliations: [
        { id: 9, lines: [line(ACCOUNT, ["H1", "H2"], "1.5"), line(CONTRACT, [], "0")] },
        { id: 4, lines: [line(ACCOUNT, ["H1"], "7")] },
      ],
    };
    expect(packLines(pack)).toEqual([{ account: ACCOUNT, units: 150n }]);
    expect(packLines({ ...pack, reconciliations: [] })).toEqual([]);
  });
});
