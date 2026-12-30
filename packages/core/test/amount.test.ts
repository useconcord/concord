import { describe, expect, it } from "vitest";
import { parseUnits } from "../src/index.js";

describe("parseUnits on hostile input", () => {
  it("reads a very long run of zeros in linear time", () => {
    // Backtracking over the zeros would take tens of seconds here, and registers are uploads.
    const zeros = "0".repeat(200_000);
    const started = performance.now();
    expect(() => parseUnits(`1.${zeros}1`)).toThrow(/more than 7 decimal places/);
    expect(parseUnits(`1.5${zeros}`)).toBe(15_000_000n);
    expect(parseUnits(`1.${zeros}`)).toBe(10_000_000n);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
