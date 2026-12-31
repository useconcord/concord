export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Set by the server on the few errors the dashboard acts on. */
    readonly code?: string,
  ) {
    super(message);
  }
}

/** The workspace this tab is showing. Sent with every call so a stale tab cannot act on another. */
let shownOrg: string | undefined;

export function showOrg(orgId: string | undefined): void {
  shownOrg = orgId;
}

/** Raised when the server no longer recognises the session, wherever the call came from. */
export const UNAUTHORIZED = "concord:unauthorized";

/** Raised when the session has moved to another workspace than the one this tab shows. */
export const DIFFERENT_WORKSPACE = "concord:different-workspace";
/** The server's `code` for it. The status alone is not enough: a taken email is a 409 too. */
const DIFFERENT_WORKSPACE_CODE = "different_workspace";
export const isDifferentWorkspace = (e: unknown): boolean =>
  e instanceof ApiError && e.code === DIFFERENT_WORKSPACE_CODE;

function headers(json: boolean): HeadersInit {
  const h: Record<string, string> = {};
  if (json) h["content-type"] = "application/json";
  if (shownOrg) h["x-concord-org"] = shownOrg;
  return h;
}

/** `org` is the workspace the call was made for. */
async function failure(res: Response, fallback: string, path: string, org: string | undefined): Promise<ApiError> {
  const detail = (await res.json().catch(() => null)) as { error?: string; code?: string } | null;
  // Credential-entry and invite errors do not imply the active session expired.
  const sessionEndpoint = path === "/auth/me" || path === "/auth/session";
  const protectedEndpoint = !path.startsWith("/auth/") || sessionEndpoint;
  if (res.status === 401 && protectedEndpoint) window.dispatchEvent(new Event(UNAUTHORIZED));
  // An answer to a call made before the tab moved on says nothing about what it shows now.
  if (detail?.code === DIFFERENT_WORKSPACE_CODE && org === shownOrg)
    window.dispatchEvent(new Event(DIFFERENT_WORKSPACE));
  return new ApiError(detail?.error ?? `${fallback} (${res.status})`, res.status, detail?.code);
}

/** How long a call may take before it is given up on. Uploads read and parse a whole file, so they get longer. */
export const REQUEST_TIMEOUT_MS = 30_000;
export const UPLOAD_TIMEOUT_MS = 5 * 60_000;
/** The routes the server treats as uploads (see the body limits in the API). */
const UPLOAD_PATH = /\/(registers|journal|instructions)$/;

export interface ApiInit {
  method?: string;
  body?: unknown;
  /** Lets the caller cancel the call, for example when the page it was made for is gone. */
  signal?: AbortSignal;
  /** Overrides the time limit, in milliseconds. */
  timeoutMs?: number;
}

/** A call that never reached the server. Kept apart so that only these are ever retried. */
class Unreachable extends ApiError {}

async function attempt<T>(path: string, method: string, init: ApiInit, timeoutMs: number): Promise<T> {
  const org = shownOrg;
  const controller = new AbortController();
  let timedOut = false;
  // A timer of our own rather than AbortSignal.timeout, so one limit covers the answer and the reading of its body.
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const cancel = () => controller.abort();
  if (init.signal?.aborted) cancel();
  else init.signal?.addEventListener("abort", cancel, { once: true });
  const stopped = () =>
    new ApiError(
      timedOut ? "The Concord server did not answer in time. Try again." : "The request was cancelled.",
      0,
    );
  try {
    let res: Response;
    try {
      res = await fetch(`/api${path}`, {
        method,
        headers: headers(init.body !== undefined),
        credentials: "same-origin",
        signal: controller.signal,
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
    } catch {
      if (controller.signal.aborted) throw stopped();
      throw new Unreachable("The Concord server is not reachable. Check your connection and try again.", 0);
    }
    try {
      if (!res.ok) throw await failure(res, "Request failed", path, org);
      if (res.status === 204) return undefined as T;
      try {
        return (await res.json()) as T;
      } catch {
        if (controller.signal.aborted) throw stopped();
        throw new ApiError("The server sent an unexpected response.", res.status);
      }
    } catch (e) {
      if (controller.signal.aborted && !(e instanceof ApiError && e.status !== 0)) throw stopped();
      throw e;
    }
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener("abort", cancel);
  }
}

export async function api<T>(path: string, init: ApiInit = {}): Promise<T> {
  const method = init.method ?? (init.body === undefined ? "GET" : "POST");
  const timeoutMs = init.timeoutMs ?? (method !== "GET" && UPLOAD_PATH.test(path) ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
  try {
    return await attempt<T>(path, method, init, timeoutMs);
  } catch (e) {
    // A read that never got through may be repeated once. Anything that writes is never repeated: the
    // server may have acted on it before the connection dropped. A timeout or a cancel is not repeated either.
    if (method === "GET" && e instanceof Unreachable && !init.signal?.aborted) return attempt<T>(path, method, init, timeoutMs);
    throw e;
  }
}

/** Downloads go through fetch so a failure can be shown in place instead of on a blank page. */
export async function download(path: string, fallbackName: string): Promise<string> {
  const org = shownOrg;
  const res = await fetch(`/api${path}`, { headers: headers(false), credentials: "same-origin" });
  if (!res.ok) throw await failure(res, "Download failed", path, org);
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  const bytes = await res.arrayBuffer();
  const type = res.headers.get("content-type") ?? "application/octet-stream";
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    a.remove();
    // Browsers may begin the download asynchronously after the click.
    // Keep the URL alive long enough for the download to start.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  return new TextDecoder().decode(bytes);
}

export type Network = "mainnet" | "testnet";

export interface AuthConfig {
  signup: "open" | "code";
  google: boolean;
  /** The host erases everything on restart. */
  ephemeral: boolean;
  networks: Network[];
  defaultNetwork: Network;
  /** The operator's "whom to ask for a reset link" text, or null when not configured. Plain text. */
  passwordHelp: string | null;
  /** Explorer URL template with {network}, {kind}, {id} placeholders. */
  explorerUrl?: string;
}

export type Role = "owner" | "member";

export interface Me {
  user: { id: string; email: string; name: string; hasPassword: boolean; hasGoogle: boolean };
  org: { id: string; name: string };
  role: Role;
  orgs: Array<{ id: string; name: string; role: Role }>;
}

export interface Team {
  members: Array<{ id: string; email: string; name: string; role: Role; joinedAt: string }>;
  invites: Array<{ id: string; email: string; role: Role; createdAt: string; expiresAt: string }>;
}

export interface Candidate {
  asset: string;
  code: string;
  issuer: string;
  contractId: string;
  trustlines: number;
  authorizedUnits: string;
  authRequired: boolean;
  authRevocable: boolean;
  clawbackEnabled: boolean;
}

export interface Issue {
  line: number;
  message: string;
}

export interface ImportedInstruction {
  ref: string;
  type: "authorize" | "freeze" | "unfreeze" | "clawback";
  account: string;
  issuedAt: string;
  approvedBy?: string | null;
  units?: string | null;
  reason?: string | null;
  matched?: boolean;
}

export interface JournalRow {
  ref: string;
  date: string;
  type: "issue" | "transfer" | "redeem" | "clawback";
  from: string | null;
  to: string | null;
  units: string;
  txHash: string | null;
  /** Against the latest reconciliation; null when that one matched no journal. */
  status: "matched" | "unmatched" | null;
}

export interface JournalPage {
  /** Entries in the whole journal, not only this page. */
  total: number;
  entries: JournalRow[];
}

export interface JournalImport {
  entries: number;
  issues: Issue[];
  added: number;
  /** Entries already loaded under the same ref, which the import overwrote. */
  replaced: number;
  removed: number;
}

export interface RegisterFile {
  id: number;
  asOf: string;
  source: string;
  sha256: string;
  positions: number;
  issues: Issue[];
  importedBy: string | null;
  importedAt: string;
}

export interface AssetSummary {
  id: string;
  network: Network;
  code: string;
  issuer?: string;
  name: string;
  decimals: number;
  /** "indexing" until opening balances and the starting point are in. */
  state: "indexing" | "ready";
  /** "window": no opening balances, history starts at the oldest ledger the RPC keeps. */
  startMode: "baseline" | "ledger" | "window";
  startLedger?: number;
  baselineLedger?: number;
  historyFrom?: string;
  syncedLedger?: number;
  syncedAt?: string;
  syncError?: string;
  syncErrorAt?: string;
  ignore: string[];
  supply: string;
  holderCount: number;
  eventCount: number;
  incomplete: boolean;
  lastRun: { id: number; asOf: string; status: string; openBreaks: number } | null;
  openBreaks: { reconciliation: number; controls: number; actions: number };
}

export interface Overview {
  networks: Network[];
  assets: AssetSummary[];
}

export interface BreakHistoryEntry {
  status: "open" | "acknowledged" | "resolved";
  note: string;
  author: string;
  at: string;
  stale?: boolean;
  fingerprint?: string;
}

export interface Break {
  scope: string;
  type: string;
  severity: "high" | "medium" | "low";
  key: string;
  fingerprint: string;
  message: string;
  firstSeen?: string;
  address?: string | null;
  holderIds?: string[];
  ref?: string | null;
  txHash?: string | null;
  chainUnits?: string | null;
  registerUnits?: string | null;
  expected?: string;
  observed?: string;
  difference?: string | null;
  noteScope: string;
  status: "open" | "acknowledged" | "resolved";
  note: string | null;
  noteAuthor: string | null;
  noteAt: string | null;
  noteStale: boolean;
  history?: BreakHistoryEntry[];
}

export interface RunLine {
  address: string;
  holderIds: string[];
  chainUnits: string;
  registerUnits: string;
  difference: string;
  chainStatus: string | null;
  registerStatus: string | null;
  matched: boolean;
}

export interface MovementMatch {
  ref: string;
  eventId: string;
  txHash: string;
  by: "tx_hash" | "attributes";
}

export interface Run {
  id: number;
  asOf: string;
  createdAt: string;
  registerId: number;
  registerSha256: string;
  chainLedger: number;
  chainBehind: boolean;
  warnings: string[];
  status: "clean" | "breaks";
  summary: {
    chainSupply: string;
    registerTotal: string;
    supplyDifference: string;
    unmappedUnits: string;
    grossDifference: string;
    chainHolders: number;
    registerHolders: number;
    lines: number;
    matchedLines: number;
    breakCount: number;
  };
  lines: RunLine[];
  movement: {
    from: string | null;
    to: string;
    events: number;
    entries: number;
    matched: number;
    matches?: MovementMatch[];
  } | null;
  breaks: Break[];
  openBreaks: number;
}

export interface RunSummary {
  id: number;
  asOf: string;
  createdAt: string;
  status: string;
  /** Breaks nobody has signed off yet. The server recounts every run on a sign-off. */
  openBreaks: number;
  summary: Run["summary"];
}

export interface Holdings {
  asOf: string | null;
  ledger: number;
  supply: string;
  holderCount: number;
  incomplete: string[];
  holders: Array<{ address: string; units: string; share: number; status: string | null; ignored: boolean }>;
}

export interface ChainEvent {
  id: string;
  kind: string;
  ledger: number;
  closedAt: string;
  txHash: string;
  from: string | null;
  to: string | null;
  units: string | null;
  authorized: boolean | null;
}

export interface Action {
  id: number;
  type: "dividend" | "split" | "redemption";
  label: string;
  recordTime: string;
  params: Record<string, unknown>;
  state: "scheduled" | "pending" | "clean" | "breaks";
  reconciledAt: string | null;
  snapshot: {
    ledger: number;
    takenAt: string;
    holderCount: number;
    holders?: Array<{ address: string; units: string }>;
  } | null;
  result: {
    reconciledThrough: string | null;
    warnings: string[];
    flowAsset: { id: string; code: string };
    summary: { holders: number; expectedTotal: string; observedTotal: string; difference: string; breakCount: number };
    lines: Array<{
      address: string;
      basis: string;
      expected: string;
      observed: string;
      difference: string;
      txHashes: string[];
      status: string;
    }>;
    breaks: Break[];
  } | null;
  openBreaks: number;
}

export interface Instruction {
  ref: string;
  type: string;
  account: string;
  units: string | null;
  issuedAt: string;
  approvedBy: string | null;
  reason: string | null;
}

export interface Controls {
  asOf: string | null;
  summary: { controls: number; instructed: number; uninstructed: number; unexecuted: number; pending: number };
  records: Array<{
    eventId: string;
    type: string;
    account: string;
    units: string | null;
    ledger: number;
    closedAt: string;
    txHash: string;
    instruction: Instruction | null;
  }>;
  pending: Instruction[];
  breaks: Break[];
  openBreaks: number;
}

/** What Stellar says about the newest reconciled register: a transaction to sign, or the lines that are wrong. */
export type PreparedProof =
  | {
      status: "ready";
      reconciliationId: number;
      packId: number;
      pack: string;
      holders: number;
      units: string;
      contract: string;
      passphrase: string;
      xdr: string;
      signer: string;
    }
  | {
      status: "refused";
      reconciliationId: number;
      breaks: Array<{ account: string; holderIds: string[]; registerUnits: string; chainUnits: string }>;
    };

export interface SubmittedProof {
  hash: string;
  status: "accepted" | "refused" | "pending";
  pack: string;
}

/** What the register proof contract recorded. */
export interface PublishedProof {
  network: Network;
  contract: string;
  seq: number;
  asset: string;
  publisher: string;
  pack: string;
  linesHash: string;
  holders: number;
  /** In the asset's smallest unit. */
  units: string;
  ledger: number;
  closedAt: string;
}
