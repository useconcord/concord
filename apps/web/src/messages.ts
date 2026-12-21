/**
 * User-facing copy, by key. `t("key", { name })` returns the English text with `{name}` filled in.
 *
 * A message that depends on a number lists its plural forms and takes the number as `count`. The
 * form is chosen by the language's own rules (Intl.PluralRules), so a language with more forms
 * than English only has to list them.
 */
type Forms = { other: string } & Partial<Record<Intl.LDMLPluralRule, string>>;
export type Message = string | Forms;
export type Vars = Record<string, string | number>;

export const en = {
  // Break types, as the server names them.
  "break.QUANTITY_MISMATCH": "Quantity mismatch",
  "break.MISSING_IN_REGISTER": "Not on register",
  "break.MISSING_ON_CHAIN": "Not on chain",
  "break.UNMAPPED_HOLDER": "Unmapped holder",
  "break.STATUS_MISMATCH": "Status mismatch",
  "break.SUPPLY_MISMATCH": "Supply mismatch",
  "break.INCOMPLETE_HISTORY": "Incomplete history",
  "break.UNRECORDED_MOVEMENT": "Unrecorded movement",
  "break.UNSETTLED_ENTRY": "Unsettled entry",
  "break.MOVEMENT_AMOUNT_MISMATCH": "Movement amount mismatch",
  "break.MISSING": "Missing",
  "break.SHORT": "Short",
  "break.EXCESS": "Excess",
  "break.UNEXPECTED": "Unexpected",
  "break.UNINSTRUCTED_CONTROL": "Uninstructed control",
  "break.UNEXECUTED_INSTRUCTION": "Unexecuted instruction",
  "break.LATE_INSTRUCTION": "Late instruction",
  "break.INSTRUCTION_IN_FUTURE": "Instruction dated in the future",

  // Statuses of runs, sign-offs, corporate actions, accounts and distribution lines.
  "status.clean": "Clean",
  "status.ok": "Matched",
  "status.breaks": "Breaks",
  "status.open": "Open",
  "status.acknowledged": "Acknowledged",
  "status.resolved": "Resolved",
  "status.scheduled": "Scheduled",
  "status.pending": "Pending",
  "status.active": "Active",
  "status.frozen": "Frozen",
  "status.MISSING": "Missing",
  "status.SHORT": "Short",
  "status.EXCESS": "Excess",
  "status.UNEXPECTED": "Unexpected",

  // What the server reports back when Google sign-in does not go through.
  "google.google_exists":
    "An account with this email already exists. Sign in with its password, then connect Google under Settings.",
  "google.google_unverified": "Google has not verified that email address, so it cannot be used to sign in.",
  "google.google_cancelled": "Google sign-in was cancelled.",
  "google.google_failed": "Google sign-in did not complete. Try again.",
  "google.google_mismatch": "Connect the Google account that uses the same email address as your Concord account.",
  "google.google_invalid_email": "Google did not provide a valid email address. Check the account and try again.",
  "google.signup_code": "New workspaces need a valid sign-up code from the operator of this server.",

  // Counts.
  "signOff.failed": {
    one: "{count} break failed to sign off:",
    other: "{count} breaks failed to sign off:",
  },
  "import.notLoaded": {
    one: "{count} row of the {what} not loaded",
    other: "{count} rows of the {what} not loaded",
  },
  "import.parsed": {
    one: "Preview: {count} parsed row",
    other: "Preview: {count} parsed rows",
  },
} satisfies Record<string, Message>;

export type MessageKey = keyof typeof en;
/** Another language's messages. Whatever it leaves out is shown in English. */
export type Catalogue = Partial<Record<MessageKey, Message>>;

/** Whether a key built from a server code, such as `break.${type}`, has a message. */
export function isMessageKey(key: string): key is MessageKey {
  return Object.hasOwn(en, key);
}

/** Builds `t` for one language. `locale` is a BCP 47 tag, such as "fr". */
export function translator(locale: string, messages: Catalogue) {
  const own = new Intl.PluralRules(locale);
  const english = new Intl.PluralRules("en");
  return (key: MessageKey, vars: Vars = {}): string => {
    const translated = messages[key];
    const message: Message = translated ?? en[key];
    // English text standing in for a missing message needs English plural rules too.
    const rules = translated === undefined ? english : own;
    const text = typeof message === "string" ? message : (message[rules.select(Number(vars.count))] ?? message.other);
    // A name with no value stays visible as {name}, which is easier to spot than a gap.
    return text.replace(/\{(\w+)\}/g, (whole, name: string) =>
      Object.hasOwn(vars, name) ? String(vars[name]) : whole,
    );
  };
}

export const t = translator("en", en);
