import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { googleError } from "./Auth";
import { en, isMessageKey, t, translator } from "./messages";
import { IssueList, StatusBadge } from "./ui";

/** The copy as it read before it moved to the catalogue (#828), so a slip in the move shows up. */
const BREAKS = {
  QUANTITY_MISMATCH: "Quantity mismatch",
  MISSING_IN_REGISTER: "Not on register",
  MISSING_ON_CHAIN: "Not on chain",
  UNMAPPED_HOLDER: "Unmapped holder",
  STATUS_MISMATCH: "Status mismatch",
  SUPPLY_MISMATCH: "Supply mismatch",
  INCOMPLETE_HISTORY: "Incomplete history",
  UNRECORDED_MOVEMENT: "Unrecorded movement",
  UNSETTLED_ENTRY: "Unsettled entry",
  MOVEMENT_AMOUNT_MISMATCH: "Movement amount mismatch",
  MISSING: "Missing",
  SHORT: "Short",
  EXCESS: "Excess",
  UNEXPECTED: "Unexpected",
  UNINSTRUCTED_CONTROL: "Uninstructed control",
  UNEXECUTED_INSTRUCTION: "Unexecuted instruction",
  LATE_INSTRUCTION: "Late instruction",
  INSTRUCTION_IN_FUTURE: "Instruction dated in the future",
};

const STATUSES: Array<[status: string, label: string, tone: string]> = [
  ["clean", "Clean", "text-ok"],
  ["ok", "Matched", "text-ok"],
  ["breaks", "Breaks", "text-bad"],
  ["open", "Open", "text-bad"],
  ["acknowledged", "Acknowledged", "text-warn"],
  ["resolved", "Resolved", "text-ok"],
  ["scheduled", "Scheduled", "text-muted"],
  ["pending", "Pending", "text-muted"],
  ["active", "Active", "text-muted"],
  ["frozen", "Frozen", "text-warn"],
  ["MISSING", "Missing", "text-bad"],
  ["SHORT", "Short", "text-bad"],
  ["EXCESS", "Excess", "text-bad"],
  ["UNEXPECTED", "Unexpected", "text-warn"],
  // A status the dashboard does not know yet is shown as the server sent it.
  ["brand_new", "brand_new", "text-muted"],
  ["toString", "toString", "text-muted"],
];

const GOOGLE: Array<[code: string | undefined, text: string | undefined]> = [
  [
    "google_exists",
    "An account with this email already exists. Sign in with its password, then connect Google under Settings.",
  ],
  ["google_unverified", "Google has not verified that email address, so it cannot be used to sign in."],
  ["google_cancelled", "Google sign-in was cancelled."],
  ["google_failed", "Google sign-in did not complete. Try again."],
  ["google_mismatch", "Connect the Google account that uses the same email address as your Concord account."],
  ["google_invalid_email", "Google did not provide a valid email address. Check the account and try again."],
  ["signup_code", "New workspaces need a valid sign-up code from the operator of this server."],
  // An unknown code gets the general message; no code means no error.
  ["something_else", "Google sign-in did not complete. Try again."],
  ["toString", "Google sign-in did not complete. Try again."],
  ["", undefined],
  [undefined, undefined],
];

describe("copy moved to the catalogue", () => {
  it("keeps every break label", () => {
    const moved = Object.entries(en).filter(([key]) => key.startsWith("break."));
    expect(Object.fromEntries(moved.map(([key, text]) => [key.slice("break.".length), text]))).toEqual(BREAKS);
  });

  it.each(STATUSES)("shows the status %s as %s", (status, label, tone) => {
    const badge = render(<StatusBadge status={status} />).container.firstElementChild;
    expect(badge).toHaveTextContent(label);
    expect(badge).toHaveClass(tone);
  });

  it.each(GOOGLE)("explains the Google error %s", (code, text) => {
    expect(googleError(code)).toBe(text);
  });

  it.each([
    [1, "1 row of the register not loaded"],
    [2, "2 rows of the register not loaded"],
  ])("counts %i rejected rows", (n, text) => {
    const issues = Array.from({ length: n }, (_, i) => ({ line: i + 2, message: "bad units" }));
    const { container } = render(<IssueList issues={issues} what="register" />);
    expect(container.querySelector("summary")?.textContent).toBe(text);
  });
});

describe("t", () => {
  it.each([
    [0, "0 breaks failed to sign off:"],
    [1, "1 break failed to sign off:"],
    [2, "2 breaks failed to sign off:"],
  ])("picks the plural form for %i", (count, text) => {
    expect(t("signOff.failed", { count })).toBe(text);
  });

  it("fills in values as they are, and leaves a name without one visible", () => {
    expect(t("import.notLoaded", { count: 1, what: "$& {count}" })).toBe("1 row of the $& {count} not loaded");
    expect(t("import.notLoaded", { count: 1 })).toBe("1 row of the {what} not loaded");
  });

  it("knows which keys exist, without counting what every object inherits", () => {
    expect(isMessageKey("break.SHORT")).toBe(true);
    expect(isMessageKey("break.NOPE")).toBe(false);
    expect(isMessageKey("toString")).toBe(false);
  });
});

describe("another language", () => {
  it("uses its own messages and falls back to English for the rest", () => {
    const fr = translator("fr", { "status.open": "Ouvert" });
    expect(fr("status.open")).toBe("Ouvert");
    expect(fr("status.clean")).toBe("Clean");
  });

  it("uses English plural rules for an English fallback", () => {
    // French counts 0 as singular; English does not.
    const fr = translator("fr", { "import.parsed": { one: "{count} ligne lue", other: "{count} lignes lues" } });
    expect(fr("import.parsed", { count: 0 })).toBe("0 ligne lue");
    expect(fr("signOff.failed", { count: 0 })).toBe("0 breaks failed to sign off:");
  });

  it("supports languages with more than two plural forms", () => {
    const pl = translator("pl", {
      "import.parsed": {
        one: "{count} wiersz",
        few: "{count} wiersze",
        many: "{count} wierszy",
        other: "{count} wiersza",
      },
    });
    expect([1, 2, 5, 22].map((count) => pl("import.parsed", { count }))).toEqual([
      "1 wiersz",
      "2 wiersze",
      "5 wierszy",
      "22 wiersze",
    ]);
  });
});
