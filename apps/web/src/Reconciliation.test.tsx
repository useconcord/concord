import { describe, expect, it } from "vitest";
import type { RegisterFile } from "./api";
import { findDuplicateRegister, sha256Utf8 } from "./tabs/Reconciliation";

describe("register duplicate sha256 detection", () => {
  it("computes the exact UTF-8 SHA-256 hex digest matching the server", async () => {
    // Known SHA-256 of "hello"
    expect(await sha256Utf8("hello")).toBe("2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
  });

  it("matches an existing RegisterFile by sha256 digest", async () => {
    const csv = "holder_id,units\nH1,100\n";
    const digest = await sha256Utf8(csv);
    const existing: RegisterFile[] = [
      {
        id: 1,
        asOf: "2026-12-10T00:00:00Z",
        source: "dec10.csv",
        sha256: digest,
        positions: 1,
        issues: [],
        importedBy: null,
        importedAt: "2026-12-10T01:00:00Z",
      },
    ];
    expect(findDuplicateRegister(digest, existing)).toEqual(existing[0]);
    expect(findDuplicateRegister("0".repeat(64), existing)).toBeUndefined();
  });
});
