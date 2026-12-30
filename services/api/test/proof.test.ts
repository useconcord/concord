import { Address, StrKey, scValToBigInt } from "@stellar/stellar-sdk";
import { proofLinesXdr } from "@concord/core";
import { describe, expect, it } from "vitest";
import { encodeLines, linesHash } from "../src/proof.js";

const account = (first: number) => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, first));
const contract = StrKey.encodeContract(Buffer.alloc(32, 0));
const decode = (lines: Parameters<typeof encodeLines>[0]) => {
  const encoded = encodeLines(lines);
  if (encoded.type !== "scvMap" || !encoded.map) throw new Error("not a map");
  return encoded.map.map((e) => [Address.fromScVal(e.key).toString(), scValToBigInt(e.val)]);
};

describe("register proof lines", () => {
  it("orders accounts by their bytes, then contracts, whatever order they arrive in", () => {
    const sorted = [...Array(256).keys()].map((i) => ({ account: account(i), units: BigInt(i) }));
    const all = [...sorted, { account: contract, units: 7n }];
    const expected = all.map((l) => [l.account, l.units]);
    expect(decode(all)).toEqual(expected);
    expect(decode([...all].reverse())).toEqual(expected);
    // The text order is not the byte order, which is why the encoder does not sort strings.
    expect([...sorted].map((l) => l.account).sort()).not.toEqual(sorted.map((l) => l.account));
  });

  it("gives one hash per register, regardless of line order", () => {
    const a = { account: account(1), units: 1000n };
    const b = { account: account(2), units: 250n };
    expect(linesHash([a, b])).toMatch(/^[0-9a-f]{64}$/);
    expect(linesHash([b, a])).toBe(linesHash([a, b]));
    expect(linesHash([a, { ...b, units: 251n }])).not.toBe(linesHash([a, b]));
  });

  it("refuses an account listed twice", () => {
    const line = { account: account(1), units: 1n };
    expect(() => encodeLines([line, line])).toThrow(/appears twice/);
    expect(() => proofLinesXdr([line, line])).toThrow(/appears twice/);
  });

  it("gets the same bytes from core's encoder as from the Stellar SDK", () => {
    const amounts = [0n, 1n, 50_000_000_000n, 2n ** 64n - 1n, 2n ** 64n, 2n ** 127n - 1n, -1n, -(2n ** 127n)];
    const lines = [...Array(256).keys()].map((i) => ({ account: account(i), units: amounts[i % amounts.length]! }));
    for (const set of [[], lines.slice(3, 4), [{ account: contract, units: 7n }, ...lines]]) {
      expect(Buffer.from(proofLinesXdr(set)).toString("hex")).toBe(Buffer.from(encodeLines(set).toXDR()).toString("hex"));
    }
  });
});
