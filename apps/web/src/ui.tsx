import { formatUnits, parseInstructionsCsv, parseJournalCsv, parseRegisterCsv } from "@concord/core";
import { ArrowSquareOut, Check, Copy, DownloadSimple, WarningCircle } from "@phosphor-icons/react";
import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { download, type Issue, type Network } from "./api";
import { isMessageKey, t } from "./messages";

/** The network of whatever is on screen, so explorer links point at the right ledger. */
export const NetworkContext = createContext<Network>("mainnet");

export type TimeZoneMode = "utc" | "local";

export interface DisplayPrefs {
  timeZone: TimeZoneMode;
  localeNumbers: boolean;
  /** Optional explicit BCP 47 locale override (primarily for tests); defaults to browser locale when localeNumbers is true. */
  locale?: string;
}

const DEFAULT_PREFS: DisplayPrefs = { timeZone: "utc", localeNumbers: false };
export const DisplayPrefsContext = createContext<DisplayPrefs>(DEFAULT_PREFS);

let activeTimeZone: TimeZoneMode = "utc";

function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "local";
  } catch {
    return "local";
  }
}

export function formatLocalTimeHint(mode: TimeZoneMode = activeTimeZone): string {
  const tz = localTimeZone();
  return mode === "local" ? `Your local time (${tz}). Tables show local time.` : `Your local time (${tz}). Tables show UTC.`;
}

/** Shown under date pickers; updates dynamically when the time-zone preference changes. */
export let LOCAL_TIME_HINT = formatLocalTimeHint("utc");

export function setDisplayTimeZone(mode: TimeZoneMode): void {
  activeTimeZone = mode;
  LOCAL_TIME_HINT = formatLocalTimeHint(mode);
}

const TIMEZONE_KEY = "concord.timezone";
const LOCALE_NUMBERS_KEY = "concord.localeNumbers";

export function readStoredTimeZone(): TimeZoneMode {
  try {
    return localStorage.getItem(TIMEZONE_KEY) === "local" ? "local" : "utc";
  } catch {
    return "utc";
  }
}

export function writeStoredTimeZone(mode: TimeZoneMode): void {
  try {
    localStorage.setItem(TIMEZONE_KEY, mode);
  } catch {
    // The choice still holds for this visit.
  }
}

export function readStoredLocaleNumbers(): boolean {
  try {
    return localStorage.getItem(LOCALE_NUMBERS_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeStoredLocaleNumbers(enabled: boolean): void {
  try {
    localStorage.setItem(LOCALE_NUMBERS_KEY, enabled ? "1" : "0");
  } catch {
    // The choice still holds for this visit.
  }
}

export const DEFAULT_EXPLORER_URL = "https://stellar.expert/explorer/{network}/{kind}/{id}";
/** Configurable block explorer URL template from `/auth/config`. */
export const ExplorerContext = createContext<string>(DEFAULT_EXPLORER_URL);

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function crc16XModem(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    let code = ((crc >> 8) ^ byte) & 0xff;
    code ^= code >> 4;
    crc = ((crc << 8) ^ (code << 12) ^ (code << 5) ^ code) & 0xffff;
  }
  return crc;
}

function decodeBase32(str: string): Uint8Array | null {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of str) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >> bits) & 0xff);
    }
  }
  if (bits > 0 && (value & ((1 << bits) - 1)) !== 0) return null;
  return new Uint8Array(out);
}

function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[(value >> bits) & 31];
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/**
 * Decodes a valid Stellar SEP-23 muxed address (`M...`, 69 chars) to its underlying `G...`
 * Ed25519 base account, returning null if the address is malformed or fails CRC-16.
 */
export function muxedToBaseAccount(address: string): string | null {
  if (!/^M[A-Z2-7]{68}$/.test(address)) return null;
  const raw = decodeBase32(address);
  // 1 version byte (0x60 = 12 << 3) + 32 ed25519 pubkey bytes + 8 muxed id bytes + 2 CRC16 bytes = 43 bytes.
  if (!raw || raw.length !== 43 || raw[0] !== 0x60) return null;
  const expectedCrc = crc16XModem(raw.subarray(0, 41));
  const actualCrc = raw[41]! | (raw[42]! << 8);
  if (actualCrc !== expectedCrc) return null;
  const base = new Uint8Array(35);
  base[0] = 0x30; // 6 << 3 -> 'G'
  base.set(raw.subarray(1, 33), 1);
  const baseCrc = crc16XModem(base.subarray(0, 33));
  base[33] = baseCrc & 0xff;
  base[34] = (baseCrc >> 8) & 0xff;
  return encodeBase32(base);
}

export function buildExplorerUrl(
  template: string,
  network: Network,
  kind: "account" | "contract" | "tx",
  id: string,
): string | null {
  const effective = template.trim() || DEFAULT_EXPLORER_URL;
  if (!/^https?:\/\//i.test(effective)) return null;
  const net = network === "mainnet" ? "public" : "testnet";
  return effective
    .replaceAll("{network}", net)
    .replaceAll("{kind}", kind)
    .replaceAll("{id}", encodeURIComponent(id));
}

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setLoading(true);
    load()
      .then((d) => {
        if (!live) return;
        setData(d);
        setError(undefined);
      })
      .catch((e: Error) => live && setError(e.message))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- caller controls invalidation via deps array and reload tick
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload };
}

/** Runs an action with busy and error state for a form or a button. */
/** Wrap an async mutation; `run` returns `true` on success and `false` on error. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run };
}

type Variant = "primary" | "quiet" | "danger";
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean };

const LOOKS: Record<Variant, string> = {
  primary: "bg-accent text-accent-ink border-accent hover:opacity-90",
  quiet: "bg-surface text-text border-line-strong hover:bg-sunken",
  danger: "bg-surface text-bad border-bad hover:bg-bad-bg",
};
const BUTTON =
  "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded border px-3 text-[13px] font-medium transition-[transform,background-color,opacity] duration-150 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50";

/** Standard dashboard button (defaults to `type="button"` and disables while `busy`). */
export function Button({
  variant = "quiet",
  busy,
  className = "",
  children,
  disabled,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={`${BUTTON} ${LOOKS[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

/** A link that reads as a button, for navigations that leave the page. */
export function LinkButton({
  variant = "quiet",
  className = "",
  children,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: Variant }) {
  return (
    <a {...rest} className={`${BUTTON} ${LOOKS[variant]} ${className}`}>
      {children}
    </a>
  );
}

/** Two or three exclusive choices, set side by side. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded border border-line-strong bg-sunken p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={`h-6 rounded-[3px] px-2.5 text-xs font-medium transition-colors duration-150 ${o.value === value ? "bg-surface text-text shadow-[0_0_0_1px_var(--line-strong)]" : "text-muted hover:text-text"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[13px] font-medium">{label}</span>
      {children}
      {hint && !error && <span className="text-xs text-muted">{hint}</span>}
      {error && <span className="text-xs text-bad">{error}</span>}
    </label>
  );
}

export const inputClass =
  "h-8 w-full rounded border border-line-strong bg-surface px-2.5 text-[13px] text-text placeholder:text-muted file:mr-3 file:border-0 file:bg-transparent file:text-[13px] file:font-medium file:text-text";

const TONES = {
  ok: "bg-ok-bg text-ok",
  bad: "bg-bad-bg text-bad",
  warn: "bg-warn-bg text-warn",
  neutral: "bg-sunken text-muted",
} as const;

export function Badge({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-5 items-center whitespace-nowrap rounded px-1.5 text-xs font-medium ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}

const STATUS_TONES = new Map<string, keyof typeof TONES>([
  ["clean", "ok"],
  ["ok", "ok"],
  ["breaks", "bad"],
  ["open", "bad"],
  ["acknowledged", "warn"],
  ["resolved", "ok"],
  ["scheduled", "neutral"],
  ["pending", "neutral"],
  ["active", "neutral"],
  ["frozen", "warn"],
  ["MISSING", "bad"],
  ["SHORT", "bad"],
  ["EXCESS", "bad"],
  ["UNEXPECTED", "warn"],
]);

export function StatusBadge({ status }: { status: string }) {
  const key = `status.${status}`;
  return <Badge tone={STATUS_TONES.get(status) ?? "neutral"}>{isMessageKey(key) ? t(key) : status}</Badge>;
}

export function short(value: string): string {
  return value.length > 14 ? `${value.slice(0, 5)}…${value.slice(-5)}` : value;
}

/** Render a truncated Stellar address with click-to-copy. Use for all Stellar addresses. */
export function Addr({ value }: { value: string | null | undefined }) {
  const network = useContext(NetworkContext);
  const template = useContext(ExplorerContext);
  const [copied, setCopied] = useState(false);
  if (!value) return <span className="text-muted">none</span>;

  let kind: "account" | "contract" | null = null;
  let linkId: string | null = null;
  if (/^[GC][A-Z2-7]{55}$/.test(value)) {
    kind = value.startsWith("C") ? "contract" : "account";
    linkId = value;
  } else if (/^M[A-Z2-7]{68}$/.test(value)) {
    const base = muxedToBaseAccount(value);
    if (base) {
      kind = "account";
      linkId = base;
    }
  }
  const href = kind && linkId ? buildExplorerUrl(template, network, kind, linkId) : null;
  const explorerName = template === DEFAULT_EXPLORER_URL ? "Stellar Expert" : "block explorer";

  return (
    <span data-full-value={value} className="group inline-flex items-center gap-1">
      <button
        type="button"
        title={`${value} (click to copy)`}
        onClick={() => {
          // The clipboard is only there on a secure page; without it the full value is still in the tooltip.
          void navigator.clipboard
            ?.writeText(value)
            .then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            })
            .catch(() => undefined);
        }}
        className="num inline-flex items-center gap-1 rounded hover:text-accent"
      >
        {short(value)}
        {copied ? (
          <Check size={12} />
        ) : (
          <Copy size={12} className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" />
        )}
      </button>
      {href && kind && (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${kind} on ${explorerName}`}
          title={linkId !== value ? `Open base account ${linkId} on ${explorerName}` : `Open on ${explorerName}`}
          className="rounded text-muted opacity-0 hover:text-accent focus-visible:opacity-100 group-hover:opacity-100"
        >
          <ArrowSquareOut size={12} />
        </a>
      )}
    </span>
  );
}

export function Tx({ hash }: { hash: string | null | undefined }) {
  const network = useContext(NetworkContext);
  const template = useContext(ExplorerContext);
  if (!hash) return null;
  const href = buildExplorerUrl(template, network, "tx", hash);
  if (!href) {
    return (
      <span className="num" title={hash}>
        {hash.slice(0, 8)}
      </span>
    );
  }
  return (
    <span data-full-value={hash} className="inline-flex items-center">
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="num inline-flex items-center gap-1 hover:text-accent"
        title={hash}
      >
        {hash.slice(0, 8)}
        <ArrowSquareOut size={12} />
      </a>
    </span>
  );
}

/** Remove redundant fractional zeros without ever altering integer digits. */
export function trimFractionalZeros(value: string): string {
  if (!value.includes(".")) return value;
  return value.replace(/0+$/, "").replace(/\.$/, "") || "0";
}

/** Formats an exact decimal string with Intl.NumberFormat grouping (no float conversion). */
export function formatExactAmount(
  value: string,
  options: { localeNumbers?: boolean; locale?: string } = {},
): { sign: string; whole: string; decimal: string; frac?: string } {
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [rawWhole = "0", frac] = unsigned.split(".");
  const loc = options.localeNumbers ? options.locale : "en-US";
  let whole: string;
  let decimal = ".";
  try {
    const nf = new Intl.NumberFormat(loc, { useGrouping: true });
    whole = /^\d+$/.test(rawWhole) ? nf.format(BigInt(rawWhole)) : rawWhole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    decimal = nf.formatToParts(1.1).find((part) => part.type === "decimal")?.value ?? ".";
  } catch {
    whole = rawWhole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  return {
    sign: negative ? "-" : "",
    whole,
    decimal,
    ...(frac !== undefined ? { frac } : {}),
  };
}

/** Render a token quantity in tabular numerals with trailing zeros trimmed. Use for all token amounts. */
export function Units({ value, signed }: { value: string | null | undefined; signed?: boolean }) {
  const prefs = useContext(DisplayPrefsContext);
  if (value === null || value === undefined) return <span className="text-muted">n/a</span>;
  const formatted = formatExactAmount(value, prefs);
  const sign = formatted.sign || (signed && value !== "0" ? "+" : "");
  const tone = signed && value !== "0" ? "text-bad" : "";
  return (
    <span className={`num ${tone}`}>
      {sign}
      {formatted.whole}
      {formatted.frac && (
        <span className="opacity-60">
          {formatted.decimal}
          {formatted.frac}
        </span>
      )}
    </span>
  );
}

/** Format an ISO-8601 timestamp in UTC (default) or local time per the active display preference. */
export function when(iso: string | null | undefined, mode: TimeZoneMode = activeTimeZone): string {
  if (!iso) return "never";
  if (mode === "local") {
    const date = new Date(iso);
    if (!Number.isNaN(date.getTime())) {
      const pad = (n: number) => String(n).padStart(2, "0");
      const ymd = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
      const hms = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
      let tzLabel = localTimeZone();
      try {
        tzLabel =
          new Intl.DateTimeFormat(undefined, { timeZoneName: "short" })
            .formatToParts(date)
            .find((part) => part.type === "timeZoneName")?.value ?? tzLabel;
      } catch {
        // Keep localTimeZone fallback.
      }
      return `${ymd} ${hms} ${tzLabel}`;
    }
  }
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
}

/** A datetime-local value, which the browser reads in the viewer's own zone, as an ISO instant. */
export function localToIso(value: string): string {
  return new Date(value).toISOString();
}

export function ErrorNote({ message }: { message: string }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded bg-bad-bg px-3 py-2 text-[13px] text-bad">
      <WarningCircle size={16} className="mt-0.5 shrink-0" />
      {message}
    </p>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return <div className="rounded bg-warn-bg px-3 py-2 text-[13px] text-warn">{children}</div>;
}

/** Rows a CSV import turned away, with the line each came from. */
export function IssueList({ issues, what }: { issues: Issue[]; what: string }) {
  if (issues.length === 0) return null;
  return (
    <details className="rounded bg-warn-bg px-3 py-2 text-[13px] text-warn" open={issues.length <= 5}>
      <summary className="cursor-pointer font-medium">
        {t("import.notLoaded", { count: issues.length, what })}
      </summary>
      <ul className="mt-2 flex max-h-56 flex-col gap-1 overflow-y-auto">
        {issues.map((issue, index) => (
          <li key={`${issue.line}-${index}`} className="flex gap-3">
            <span className="num shrink-0">line {issue.line}</span>
            <span>{issue.message}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Downloads a CSV holding only the header row an import expects. */
export function TemplateLink({ kind }: { kind: "register" | "journal" | "instructions" }) {
  const { error, run } = useAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => void run(() => download(`/templates/${kind}.csv`, `concord-${kind}-template.csv`))}
        className="inline-flex items-center gap-1 rounded text-xs font-medium text-accent hover:underline"
      >
        <DownloadSimple size={12} />
        Blank template
      </button>
      {error && <span className="text-xs text-bad">{error}</span>}
    </span>
  );
}

const APP_VERSION = "0.1.0";
let clientErrorReportingDisabled = false;

/** For tests: re-enable client error reporting after a 404 disabled it. */
export function resetClientErrorReporting(): void {
  clientErrorReportingDisabled = false;
}

function sanitizedRoute(): string {
  try {
    const raw = (location.hash || "#/").split("?", 1)[0] ?? "#/";
    return raw.replace(/(#\/(?:invite|reset)\/)[^/?#]+/i, "$1:token").slice(0, 200);
  } catch {
    return "#/";
  }
}

/**
 * Posts only technical render-crash fields to the optional `/api/client-errors` endpoint.
 * Skips further reports once the endpoint answers 404, and never sends personal data or cookies.
 */
export async function reportClientError(payload: { message: string; componentStack: string }): Promise<void> {
  if (clientErrorReportingDisabled || typeof fetch !== "function") return;
  try {
    const res = await fetch("/api/client-errors", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "omit",
      body: JSON.stringify({
        message: payload.message.slice(0, 500),
        componentStack: payload.componentStack.slice(0, 4000),
        route: sanitizedRoute(),
        appVersion: APP_VERSION,
      }),
    });
    if (res.status === 404) {
      clientErrorReportingDisabled = true;
    }
  } catch {
    // Reporting is best-effort and must never cause a secondary failure.
  }
}

/** Keeps one broken screen from blanking the whole dashboard. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { message?: string }> {
  override state: { message?: string } = {};

  static getDerivedStateFromError(error: Error) {
    return { message: error.message };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    void reportClientError({
      message: error.message || "Unexpected render error",
      componentStack: info.componentStack ?? "",
    });
  }

  override render() {
    if (this.state.message === undefined) return this.props.children;
    return (
      <div className="flex flex-col items-start gap-3">
        <ErrorNote message={`This screen stopped working: ${this.state.message}`} />
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => this.setState({ message: undefined })}>
            Try again
          </Button>
          <Button onClick={() => location.reload()}>Reload</Button>
        </div>
      </div>
    );
  }
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded border border-dashed border-line-strong px-6 py-10">
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 max-w-[60ch] text-[13px] text-muted">{children}</div>}
    </div>
  );
}

export function Skeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2" role="group" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton h-8" />
      ))}
    </div>
  );
}

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** Figures set in a row with hairlines between them, not boxed cards. */
export function Figures({ items }: { items: Array<{ label: string; value: ReactNode; tone?: "bad" | "ok" }> }) {
  return (
    <dl className="grid grid-cols-2 gap-y-4 border-y border-line py-4 md:grid-flow-col md:auto-cols-fr md:grid-cols-none md:divide-x md:divide-line">
      {items.map((item) => (
        <div key={item.label} className="flex flex-col gap-1 md:px-4 md:first:pl-0">
          <dt className="text-xs text-muted">{item.label}</dt>
          <dd
            className={`text-lg font-semibold ${item.tone === "bad" ? "text-bad" : item.tone === "ok" ? "text-ok" : ""}`}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function TableWrap({ children }: { children: ReactNode }) {
  return <div className="overflow-x-auto rounded border border-line bg-surface">{children}</div>;
}

/** Lists longer than this mount only the rows in view. Shorter ones render as a plain table. */
export const WINDOW_AFTER_ROWS = 100;
const ROW_HEIGHT = 44;
const VIEWPORT_HEIGHT = 480;
const OVERSCAN = 8;

/** True while the page is being printed, when every row has to be on the paper. */
function usePrinting(): boolean {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const on = () => flushSync(() => setPrinting(true));
    const off = () => setPrinting(false);
    window.addEventListener("beforeprint", on);
    window.addEventListener("afterprint", off);
    return () => {
      window.removeEventListener("beforeprint", on);
      window.removeEventListener("afterprint", off);
    };
  }, []);
  return printing;
}

/**
 * A table for long lists (holdings, positions, entitlements, events). Past WINDOW_AFTER_ROWS
 * only the rows in view are in the DOM, under a header that stays put, in a box that the
 * keyboard can scroll.
 */
export function PagedTable<T>({
  head,
  rows,
  rowKey,
  renderRow,
  label,
}: {
  /** The header cells. */
  head: ReactNode;
  rows: T[];
  rowKey: (row: T) => string;
  /** The cells of one row. */
  renderRow: (row: T) => ReactNode;
  label: string;
}) {
  const [scrollTop, setScrollTop] = useState(0);
  const printing = usePrinting();
  const windowed = !printing && rows.length > WINDOW_AFTER_ROWS;
  const size = Math.ceil(VIEWPORT_HEIGHT / ROW_HEIGHT) + OVERSCAN * 2;
  // Clamped so that filtering a list while scrolled far down it never leaves the box empty.
  const start = windowed
    ? Math.max(0, Math.min(Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN, rows.length - size))
    : 0;
  const end = windowed ? Math.min(rows.length, start + size) : rows.length;
  const spacer = (height: number) =>
    height > 0 && (
      <tr aria-hidden="true">
        <td colSpan={100} style={{ height, padding: 0, border: 0 }} />
      </tr>
    );

  const table = (
    <table
      className={`tbl ${windowed ? "whitespace-nowrap [&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-surface" : ""}`}
      aria-rowcount={windowed ? rows.length + 1 : undefined}
    >
      <thead>
        <tr>{head}</tr>
      </thead>
      <tbody>
        {spacer(start * ROW_HEIGHT)}
        {rows.slice(start, end).map((row, i) => (
          <tr
            key={rowKey(row)}
            aria-rowindex={windowed ? start + i + 2 : undefined}
            style={windowed ? { height: ROW_HEIGHT } : undefined}
          >
            {renderRow(row)}
          </tr>
        ))}
        {spacer((rows.length - end) * ROW_HEIGHT)}
      </tbody>
    </table>
  );

  if (!windowed) return <TableWrap>{table}</TableWrap>;
  return (
    <div className="flex flex-col gap-1">
      <div
        className="overflow-auto rounded border border-line bg-surface"
        style={{ maxHeight: VIEWPORT_HEIGHT }}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        tabIndex={0}
        role="region"
        aria-label={label}
      >
        {table}
      </div>
      <p className="text-xs text-muted">
        {rows.length} rows. Only the rows in view are loaded, so your browser's find-in-page cannot see the others.
      </p>
    </div>
  );
}

/** Mirrored from services/api/src/api.ts (10 MiB upload limit). */
export const MAX_CSV_BYTES = 10 * 1024 * 1024;

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function readBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file."));
    reader.readAsArrayBuffer(blob);
  });
}

/** A file's text, in browsers and in jsdom, which has no `File.text`. */
export async function readText(file: Blob): Promise<string> {
  return new TextDecoder().decode(await readBytes(file));
}

export type CsvEncoding = "utf-8" | "utf-16le" | "utf-16be" | "windows-1252";

/**
 * Decode raw CSV bytes by sniffing BOM (UTF-16LE, UTF-16BE, UTF-8) and falling back
 * to Windows-1252 when strict UTF-8 decoding fails. The returned string is normalized
 * Unicode text, matching the UTF-8 text the server hashes for sha256.
 */
export function decodeCsvBytes(bytes: Uint8Array): { text: string; encoding: CsvEncoding } {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder("utf-16le").decode(bytes.subarray(2)), encoding: "utf-16le" };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder("utf-16be").decode(bytes.subarray(2)), encoding: "utf-16be" };
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder("utf-8").decode(bytes.subarray(3)), encoding: "utf-8" };
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder("windows-1252").decode(bytes), encoding: "windows-1252" };
  }
}

export async function readFileWithEncoding(
  file: File | undefined | null,
): Promise<{ text: string; encoding: CsvEncoding }> {
  if (!file) throw new Error("Choose a CSV file first");
  if (file.size > MAX_CSV_BYTES) {
    throw new Error(`This file is ${formatFileSize(file.size)}, which exceeds the 10 MB upload limit.`);
  }
  const head = await readBytes(file.slice(0, 512));
  if (
    head.length >= 4 &&
    head[0] === 0x50 &&
    head[1] === 0x4b &&
    ((head[2] === 0x03 && head[3] === 0x04) || (head[2] === 0x05 && head[3] === 0x06))
  ) {
    throw new Error("This looks like an Excel workbook or ZIP archive, not a CSV file. Export it as CSV first.");
  }
  if (head.length >= 4 && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) {
    throw new Error("This looks like a PDF file, not a CSV file.");
  }
  if (head.length >= 4 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) {
    throw new Error("This looks like an image file, not a CSV file.");
  }
  return decodeCsvBytes(await readBytes(file));
}

export async function readFile(
  file: File | undefined | null,
  onEncoding?: (encoding: CsvEncoding) => void,
): Promise<string> {
  const { text, encoding } = await readFileWithEncoding(file);
  onEncoding?.(encoding);
  return text;
}

export function CsvPreview({
  kind,
  csv,
  decimals,
}: {
  kind: "register" | "journal" | "instructions";
  csv: string;
  decimals: number;
}) {
  let headers: string[] = [];
  let rows: string[][] = [];
  let totalRows = 0;
  let totalUnits: string | undefined;
  let issues: Issue[] = [];
  let parseError: string | undefined;

  try {
    if (kind === "register") {
      const parsed = parseRegisterCsv(csv, decimals);
      headers = ["Holder ID", "Name", "Account", "Units", "Status"];
      totalRows = parsed.positions.length;
      const sum = parsed.positions.reduce((acc, r) => acc + r.units, 0n);
      totalUnits = formatUnits(sum, decimals);
      rows = parsed.positions.slice(0, 20).map((r) => [
        r.holderId,
        r.holderName ?? "",
        r.account ?? "",
        formatUnits(r.units, decimals),
        r.status ?? "",
      ]);
      issues = parsed.issues;
    } else if (kind === "journal") {
      const parsed = parseJournalCsv(csv, decimals);
      headers = ["Ref", "Date", "Type", "Units", "From", "To"];
      totalRows = parsed.entries.length;
      const sum = parsed.entries.reduce((acc, e) => acc + e.units, 0n);
      totalUnits = formatUnits(sum, decimals);
      rows = parsed.entries.slice(0, 20).map((e) => [
        e.ref,
        e.date,
        e.type,
        formatUnits(e.units, decimals),
        e.from ?? "",
        e.to ?? "",
      ]);
      issues = parsed.issues;
    } else {
      const parsed = parseInstructionsCsv(csv, decimals);
      headers = ["Ref", "Type", "Account", "Issued at", "Units"];
      totalRows = parsed.instructions.length;
      rows = parsed.instructions.slice(0, 20).map((i) => [
        i.ref,
        i.type,
        i.account,
        i.issuedAt,
        i.units !== undefined ? formatUnits(i.units, decimals) : "",
      ]);
      issues = parsed.issues;
    }
  } catch (err) {
    parseError = err instanceof Error ? err.message : String(err);
  }

  if (parseError) return <ErrorNote message={`Preview failed: ${parseError}`} />;

  return (
    <div className="flex flex-col gap-2 rounded border border-line bg-sunken p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {t("import.parsed", { count: totalRows })}
          {totalUnits !== undefined ? ` · Total ${totalUnits} units` : ""}
          {issues.length > 0 ? ` · ${issues.length} rejected` : ""}
        </span>
        {totalRows > 20 && <span className="text-muted">Showing first 20 rows</span>}
      </div>
      {issues.length > 0 && <IssueList issues={issues} what={kind} />}
      {rows.length > 0 && (
        <TableWrap>
          <table className="tbl">
            <thead>
              <tr>
                {headers.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, idx) => (
                <tr key={idx}>
                  {r.map((cell, ci) => (
                    <td key={ci} className="num max-w-[180px] truncate">
                      {cell || <span className="text-muted">—</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </div>
  );
}
