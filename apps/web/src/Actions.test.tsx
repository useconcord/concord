import { describe, expect, it } from "vitest";
import { validateNewAction } from "./tabs/Actions";

const VALID_G = "G" + "A".repeat(55);
const VALID_C = "C" + "A".repeat(55);
const VALID_M = "M" + "A".repeat(68);

describe("validateNewAction", () => {
  it("accepts valid dividend input", () => {
    expect(
      validateNewAction({
        type: "dividend",
        record: "2026-12-17T10:00",
        until: "2026-12-18T10:00",
        rate: "0.05",
        payer: VALID_G,
        num: "2",
        den: "1",
      }),
    ).toEqual({});
  });

  it("accepts C and M strkey payer addresses and empty payer", () => {
    for (const payer of ["", VALID_C, VALID_M]) {
      expect(
        validateNewAction({
          type: "dividend",
          record: "2026-12-17T10:00",
          until: "",
          rate: "1.25",
          payer,
          num: "2",
          den: "1",
        }),
      ).toEqual({});
    }
  });

  it("rejects invalid rate, non-address payer, and window end before record time", () => {
    const errs = validateNewAction({
      type: "dividend",
      record: "2026-12-17T10:00",
      until: "2026-12-17T09:00",
      rate: "5%",
      payer: "not-an-address",
      num: "2",
      den: "1",
    });
    expect(errs.rate).toBeDefined();
    expect(errs.payer).toBeDefined();
    expect(errs.until).toBeDefined();
  });

  it("rejects zero or negative split ratios and accepts positive integers", () => {
    const bad = validateNewAction({
      type: "split",
      record: "2026-12-17T10:00",
      until: "",
      rate: "",
      payer: "",
      num: "0",
      den: "-1",
    });
    expect(bad.num).toBeDefined();
    expect(bad.den).toBeDefined();

    const good = validateNewAction({
      type: "split",
      record: "2026-12-17T10:00",
      until: "",
      rate: "",
      payer: "",
      num: "3",
      den: "2",
    });
    expect(good).toEqual({});
  });
});
