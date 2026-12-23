import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Break, type ChainEvent } from "./api";
import { draftKey, readDraft, useKeepDraft } from "./drafts";
import { isMessageKey, t } from "./messages";
import { useRouteQuery } from "./route";
import { useMe } from "./session";
import {
  Addr,
  Badge,
  Button,
  ErrorNote,
  Field,
  Notice,
  StatusBadge,
  TableWrap,
  Tx,
  Units,
  inputClass,
  useAction,
  useLoad,
  when,
} from "./ui";

/** A break type in words, or the type itself when the dashboard does not know it yet. */
function breakLabel(type: string): string {
  const key = `break.${type}`;
  return isMessageKey(key) ? t(key) : type;
}

const DAY_MS = 86_400_000;

/** Ages, in days, from which a break is tinted as ageing and then as stale. */
export interface AgeThresholds {
  warn: number;
  bad: number;
}
export const AGE_THRESHOLDS: AgeThresholds = { warn: 3, bad: 7 };

/**
 * Whole UTC calendar days from first seen to the run's as-of time, to agree with the UTC date shown
 * beside it. Never reads the viewer's clock, so an old run always shows the same ages.
 */
export function breakAgeDays(firstSeen: string | null | undefined, asOf: string | null | undefined): number | null {
  if (!firstSeen || !asOf) return null;
  const days = Math.floor(Date.parse(asOf) / DAY_MS) - Math.floor(Date.parse(firstSeen) / DAY_MS);
  return Number.isNaN(days) ? null : Math.max(0, days);
}

export function ageTone(days: number, thresholds: AgeThresholds = AGE_THRESHOLDS): "neutral" | "warn" | "bad" {
  if (days >= thresholds.bad) return "bad";
  return days >= thresholds.warn ? "warn" : "neutral";
}

type SortColumn = "severity" | "difference" | "firstSeen";
type SortDir = "asc" | "desc";

const SEVERITY_META: Record<Break["severity"], { label: string; tone: "bad" | "warn" | "neutral"; rank: number }> = {
  high: { label: "High", tone: "bad", rank: 3 },
  medium: { label: "Medium", tone: "warn", rank: 2 },
  low: { label: "Low", tone: "neutral", rank: 1 },
};

function SeverityBadge({ severity }: { severity: Break["severity"] }) {
  const meta = SEVERITY_META[severity] ?? { label: severity, tone: "neutral" as const, rank: 0 };
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

/** Exact magnitude comparison for decimal strings without float conversion. */
function compareDecimalMagnitude(a: string | null | undefined, b: string | null | undefined): number {
  const parse = (raw: string | null | undefined): [bigint, string] | null => {
    if (raw === null || raw === undefined) return null;
    const cleaned = raw.trim().replace(/^[+-]/, "");
    if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return null;
    const [whole = "0", frac = ""] = cleaned.split(".");
    return [BigInt(whole), frac];
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  if (pa[0] !== pb[0]) return pa[0] < pb[0] ? -1 : 1;
  const maxFrac = Math.max(pa[1].length, pb[1].length);
  const fa = pa[1].padEnd(maxFrac, "0");
  const fb = pb[1].padEnd(maxFrac, "0");
  return fa < fb ? -1 : fa > fb ? 1 : 0;
}

/** Oldest first when descending. Breaks without a date have no age and stay last either way. */
function compareByAge(a: Break, b: Break, dir: SortDir): number {
  if (!a.firstSeen || !b.firstSeen) return Number(!a.firstSeen) - Number(!b.firstSeen);
  const older = Date.parse(a.firstSeen) - Date.parse(b.firstSeen);
  return dir === "desc" ? older : -older;
}

function BreakEvents({ assetId, item }: { assetId: string; item: Break }) {
  const query = item.address
    ? `address=${encodeURIComponent(item.address)}&limit=10`
    : item.txHash
      ? `txHash=${encodeURIComponent(item.txHash)}&limit=10`
      : null;

  const events = useLoad(
    () => (query ? api<ChainEvent[]>(`/assets/${assetId}/events?${query}`) : Promise.resolve([])),
    [assetId, query],
  );

  const hasContext = Boolean(
    item.holderIds?.length || item.registerUnits || item.chainUnits || item.expected || item.observed,
  );

  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3">
      {hasContext && (
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs">
          {item.holderIds && item.holderIds.length > 0 && (
            <div className="flex gap-1.5">
              <dt className="text-muted">Register holders:</dt>
              <dd className="num">{item.holderIds.join(", ")}</dd>
            </div>
          )}
          {item.registerUnits !== undefined && item.registerUnits !== null && (
            <div className="flex gap-1.5">
              <dt className="text-muted">Register units:</dt>
              <dd>
                <Units value={item.registerUnits} />
              </dd>
            </div>
          )}
          {item.chainUnits !== undefined && item.chainUnits !== null && (
            <div className="flex gap-1.5">
              <dt className="text-muted">Chain units:</dt>
              <dd>
                <Units value={item.chainUnits} />
              </dd>
            </div>
          )}
          {item.expected !== undefined && (
            <div className="flex gap-1.5">
              <dt className="text-muted">Expected:</dt>
              <dd>
                <Units value={item.expected} />
              </dd>
            </div>
          )}
          {item.observed !== undefined && (
            <div className="flex gap-1.5">
              <dt className="text-muted">Observed:</dt>
              <dd>
                <Units value={item.observed} />
              </dd>
            </div>
          )}
        </dl>
      )}
      {query && (
        <div className="flex flex-col gap-1.5">
          <h4 className="text-xs font-medium text-muted">Recent on-chain events</h4>
          {events.loading && !events.data && <p className="text-xs text-muted">Loading events…</p>}
          {events.error && <ErrorNote message={events.error} />}
          {events.data && events.data.length === 0 && (
            <p className="text-xs text-muted">No recent on-chain events found for this break.</p>
          )}
          {events.data && events.data.length > 0 && (
            <ul className="flex flex-col gap-1 text-xs">
              {events.data.map((ev, idx) => (
                <li
                  key={`${ev.txHash}-${ev.ledger}-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-surface px-2 py-1"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium capitalize">{ev.kind}</span>
                    {ev.units && <Units value={ev.units} />}
                    <span className="text-muted">
                      ledger {ev.ledger} · {when(ev.closedAt)}
                    </span>
                  </span>
                  <Tx hash={ev.txHash} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function SignOff({ assetId, item, onDone }: { assetId: string; item: Break; onDone: () => void }) {
  const me = useMe();
  const draft = draftKey("note", assetId, item.noteScope, item.key);
  const [note, setNote] = useState(() => readDraft(draft)?.note ?? item.note ?? "");
  const discardDraft = useKeepDraft(draft, { note }, { note: item.note ?? "" });
  const { busy, error, run } = useAction();
  // Who signed is taken from the session on the server; nothing typed here can change it.
  const save = (status: Break["status"]) =>
    run(async () => {
      if (status !== "open" && !note.trim())
        throw new Error("Write a note first: it is what an auditor reads beside this sign-off.");
      await api(`/assets/${assetId}/notes`, {
        method: "PUT",
        body: { scope: item.noteScope, key: item.key, fingerprint: item.fingerprint, status, note },
      });
      discardDraft();
      onDone();
    });
  return (
    <div className="flex flex-col gap-3 bg-sunken px-3 py-3">
      <p className="text-[13px]">{item.message}</p>
      {item.noteStale && (
        <p className="text-xs text-warn">
          The figures changed after the last sign-off, so this break reopened. The earlier note is kept below.
        </p>
      )}
      <Field
        label="Note"
        hint={`Required to acknowledge or resolve. Kept in the audit export, signed as ${me.user.name} (${me.user.email}).`}
      >
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          maxLength={4000}
          className={`${inputClass} h-auto py-1.5`}
        />
      </Field>
      <p className="text-xs text-muted">
        Unsure which to choose? The{" "}
        <a
          href="https://github.com/useconcord/concord/blob/main/docs/reviewing-breaks.md"
          target="_blank"
          rel="noreferrer"
          className="font-medium text-accent hover:underline"
        >
          guide to reviewing and signing off breaks
        </a>{" "}
        explains each break type and what acknowledge, resolve and reopen mean.
      </p>
      {error && <ErrorNote message={error} />}
      <div className="flex flex-wrap gap-2">
        <Button busy={busy} onClick={() => void save("acknowledged")}>
          Acknowledge
        </Button>
        <Button busy={busy} variant="primary" onClick={() => void save("resolved")}>
          Resolve
        </Button>
        {item.status !== "open" && (
          <Button busy={busy} onClick={() => void save("open")}>
            Reopen
          </Button>
        )}
        {item.noteAt && (
          <span className="self-center text-xs text-muted">
            Last note {when(item.noteAt)}
            {item.noteAuthor ? ` by ${item.noteAuthor}` : ""}
          </span>
        )}
      </div>
      {item.history && item.history.length > 0 && (
        <div className="border-t border-line pt-3" aria-label="Sign-off history">
          <h4 className="mb-2 text-xs font-medium text-muted">Sign-off history</h4>
          <ol className="flex flex-col gap-2">
            {[...item.history]
              .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
              .map((entry, idx) => {
                const isStale =
                  entry.stale === true ||
                  (entry.fingerprint !== undefined && entry.fingerprint !== item.fingerprint) ||
                  (item.noteStale && idx === 0 && entry.stale !== false);
                return (
                  <li
                    key={`${entry.at}-${entry.author}-${idx}`}
                    className="flex flex-col gap-1 rounded border border-line bg-surface p-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={entry.status} />
                      <span className="font-medium">{entry.author}</span>
                      <span className="text-muted">{when(entry.at)}</span>
                      {isStale && <span className="text-warn">Written against older figures</span>}
                    </div>
                    {entry.note && <p className="text-[13px]">{entry.note}</p>}
                  </li>
                );
              })}
          </ol>
        </div>
      )}
      <BreakEvents assetId={assetId} item={item} />
    </div>
  );
}

/** Its own component so the table only needs a session once something is selected. */
function SharedNote({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
}) {
  const me = useMe();
  return (
    <Field
      label="Shared note"
      hint={`Required to acknowledge or resolve. Applied to each selected break, signed as ${me.user.name} (${me.user.email}).`}
    >
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={2}
        maxLength={4000}
        disabled={disabled}
        className={`${inputClass} h-auto py-1.5`}
      />
    </Field>
  );
}

/** What else the address has to name to find a break again, such as `{ run: "12" }`. */
type BreakLink = Record<string, string>;

/** The break the address names, unless it names one in another run or action than `link`. */
function linkedBreak(query: URLSearchParams, link: BreakLink | undefined): string | null {
  const elsewhere = Object.entries(link ?? {}).some(([key, value]) => query.has(key) && query.get(key) !== value);
  return elsewhere ? null : query.get("break");
}

/** Says so when the address names a break that is not in this list. Shown by BreakTable; use it alone where there is none. */
export function MissingBreakNotice({ breaks, link }: { breaks: Break[]; link?: BreakLink }) {
  const [query] = useRouteQuery();
  const key = linkedBreak(query, link);
  if (!key || breaks.some((b) => b.key === key)) return null;
  return <Notice>The break this link points to is not in this result. It may have been fixed since.</Notice>;
}

/**
 * One break list for every scope: positions, movements, distributions and controls.
 * The expanded break is kept in the address as `break`, together with `link`.
 */
export function BreakTable({
  assetId,
  breaks,
  link,
  asOf,
  ageThresholds = AGE_THRESHOLDS,
  onChange,
}: {
  assetId: string;
  breaks: Break[];
  link?: BreakLink;
  /** The run's as-of time, which ages are counted to. Without it only the date is shown. */
  asOf?: string;
  ageThresholds?: AgeThresholds;
  onChange: () => void;
}) {
  const [query, setQuery] = useRouteQuery();
  const typeFilter = query.get("breakType") ?? "";
  const rawStatus = query.get("breakStatus") ?? "";
  const statusFilter =
    rawStatus === "open" || rawStatus === "acknowledged" || rawStatus === "resolved" ? rawStatus : "";
  const rawSeverity = query.get("breakSeverity") ?? "";
  const severityFilter =
    rawSeverity === "high" || rawSeverity === "medium" || rawSeverity === "low" ? rawSeverity : "";
  const rawSort = query.get("breakSort") ?? "";
  const sortCol: SortColumn | "" =
    rawSort === "severity" || rawSort === "difference" || rawSort === "firstSeen" ? rawSort : "";
  const sortDir: SortDir = query.get("breakDir") === "asc" ? "asc" : "desc";

  const open = linkedBreak(query, link);
  const setOpen = (key: string | null) => setQuery({ ...link, break: key ?? undefined });
  const table = useRef<HTMLDivElement>(null);
  // A link can point far down a long list, so bring its break into view once.
  useEffect(() => {
    table.current?.querySelector('[aria-expanded="true"]')?.scrollIntoView?.({ block: "center" });
  }, []);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const bulkDraft = draftKey("shared-note", assetId, JSON.stringify(link ?? {}));
  const [bulkNote, setBulkNote] = useState(() => readDraft(bulkDraft)?.note ?? "");
  const discardBulkDraft = useKeepDraft(bulkDraft, { note: bulkNote }, { note: "" });
  const [bulkError, setBulkError] = useState<string>();
  const [bulkBusy, setBulkBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [lastStatus, setLastStatus] = useState<Break["status"]>("acknowledged");
  const [failures, setFailures] = useState<Array<{ item: Break; message: string }>>([]);

  const updateQuery = (
    patch: Partial<{ type: string; status: string; severity: string; sort: SortColumn | ""; dir: SortDir }>,
  ) => {
    const nextSort = patch.sort !== undefined ? patch.sort : sortCol;
    const nextDir = patch.dir !== undefined ? patch.dir : sortDir;
    const changes: Record<string, string | undefined> = {};
    if (patch.type !== undefined) changes.breakType = patch.type || undefined;
    if (patch.status !== undefined) changes.breakStatus = patch.status || undefined;
    if (patch.severity !== undefined) changes.breakSeverity = patch.severity || undefined;
    if (patch.sort !== undefined || patch.dir !== undefined) {
      changes.breakSort = nextSort || undefined;
      changes.breakDir = nextSort ? nextDir : undefined;
    }
    setQuery(changes);
  };

  const toggleSort = (col: SortColumn) => {
    if (sortCol !== col) {
      updateQuery({ sort: col, dir: "desc" });
    } else if (sortDir === "desc") {
      updateQuery({ sort: col, dir: "asc" });
    } else {
      updateQuery({ sort: "", dir: "desc" });
    }
  };

  const ariaSort = (col: SortColumn): "ascending" | "descending" | "none" =>
    sortCol !== col ? "none" : sortDir === "asc" ? "ascending" : "descending";
  const sortArrow = (col: SortColumn) => (sortCol !== col ? "" : sortDir === "asc" ? " ↑" : " ↓");

  const distribution = breaks.some((b) => b.scope === "distribution");
  const control = breaks.every((b) => b.scope === "control");
  // Control exceptions carry no first-seen date; an all-blank column says nothing.
  const firstSeen = breaks.some((b) => b.firstSeen);

  const availableTypes = useMemo(() => {
    const seen = new Set<string>();
    for (const b of breaks) seen.add(b.type);
    return [...seen];
  }, [breaks]);

  const visibleBreaks = useMemo(() => {
    const filtered = breaks.filter((b) => {
      if (typeFilter && b.type !== typeFilter) return false;
      if (statusFilter && b.status !== statusFilter) return false;
      if (severityFilter && b.severity !== severityFilter) return false;
      return true;
    });
    if (!sortCol) return filtered;
    const factor = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sortCol === "severity") {
        const ra = SEVERITY_META[a.severity]?.rank ?? 0;
        const rb = SEVERITY_META[b.severity]?.rank ?? 0;
        return (ra - rb) * factor;
      }
      if (sortCol === "difference") {
        return compareDecimalMagnitude(a.difference, b.difference) * factor;
      }
      return compareByAge(a, b, sortDir);
    });
  }, [breaks, typeFilter, statusFilter, severityFilter, sortCol, sortDir]);

  const hasFilters = Boolean(typeFilter || statusFilter || severityFilter);

  // Intersect selection with currently rendered (filtered) breaks so select-all respects active filters.
  const selectedBreaks = visibleBreaks.filter((b) => selectedKeys.has(b.key));
  const allSelected = visibleBreaks.length > 0 && selectedBreaks.length === visibleBreaks.length;

  const toggleAll = () => {
    if (allSelected) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(visibleBreaks.map((b) => b.key)));
    }
  };

  const toggleOne = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const runBulk = async (status: Break["status"], targets: Break[]) => {
    if (!bulkNote.trim()) {
      setBulkError("Write a note first: it is what an auditor reads beside this sign-off.");
      return;
    }
    setBulkError(undefined);
    setBulkBusy(true);
    setLastStatus(status);
    setFailures([]);
    setProgress({ done: 0, total: targets.length });

    const failed: Array<{ item: Break; message: string }> = [];
    const succeededKeys = new Set<string>();
    for (let i = 0; i < targets.length; i++) {
      const item = targets[i]!;
      try {
        await api(`/assets/${assetId}/notes`, {
          method: "PUT",
          body: {
            scope: item.noteScope,
            key: item.key,
            fingerprint: item.fingerprint,
            status,
            note: bulkNote,
          },
        });
        succeededKeys.add(item.key);
      } catch (err) {
        failed.push({ item, message: err instanceof Error ? err.message : String(err) });
      }
      setProgress({ done: i + 1, total: targets.length });
    }

    setBulkBusy(false);
    setFailures(failed);
    if (failed.length === 0) discardBulkDraft();
    if (succeededKeys.size > 0) {
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        for (const k of succeededKeys) next.delete(k);
        return next;
      });
      onChange();
    }
    if (failed.length === 0) {
      setBulkNote("");
      setProgress(undefined);
    }
  };

  return (
    <div ref={table} className="flex flex-col gap-3">
      <MissingBreakNotice breaks={breaks} {...(link ? { link } : {})} />
      {breaks.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by type"
              value={typeFilter}
              onChange={(e) => updateQuery({ type: e.target.value })}
              className={`${inputClass} w-auto`}
            >
              <option value="">All types</option>
              {availableTypes.map((type) => (
                <option key={type} value={type}>
                  Type: {breakLabel(type)}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => updateQuery({ status: e.target.value })}
              className={`${inputClass} w-auto`}
            >
              <option value="">All statuses</option>
              <option value="open">Status: Open</option>
              <option value="acknowledged">Status: Acknowledged</option>
              <option value="resolved">Status: Resolved</option>
            </select>
            <select
              aria-label="Filter by severity"
              value={severityFilter}
              onChange={(e) => updateQuery({ severity: e.target.value })}
              className={`${inputClass} w-auto`}
            >
              <option value="">All severities</option>
              <option value="high">Severity: High</option>
              <option value="medium">Severity: Medium</option>
              <option value="low">Severity: Low</option>
            </select>
            {hasFilters && (
              <Button type="button" onClick={() => updateQuery({ type: "", status: "", severity: "" })}>
                Clear filters
              </Button>
            )}
          </div>
          <span className="text-xs text-muted">
            {visibleBreaks.length} of {breaks.length} breaks
          </span>
        </div>
      )}
      {(selectedBreaks.length > 0 || failures.length > 0) && (
        <div className="flex flex-col gap-3 rounded border border-line bg-sunken p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-medium">
              Sign off selected ({selectedBreaks.length} of {visibleBreaks.length})
            </span>
            {selectedBreaks.length > 0 && (
              <Button
                type="button"
                disabled={bulkBusy}
                onClick={() => {
                  setSelectedKeys(new Set());
                  setFailures([]);
                  setBulkError(undefined);
                }}
              >
                Clear selection
              </Button>
            )}
          </div>
          {selectedBreaks.length > 0 && (
            <>
              <SharedNote value={bulkNote} onChange={setBulkNote} disabled={bulkBusy} />
              {bulkError && <ErrorNote message={bulkError} />}
              <div className="flex flex-wrap items-center gap-2">
                <Button busy={bulkBusy} onClick={() => void runBulk("acknowledged", selectedBreaks)}>
                  Acknowledge selected
                </Button>
                <Button busy={bulkBusy} variant="primary" onClick={() => void runBulk("resolved", selectedBreaks)}>
                  Resolve selected
                </Button>
                {progress && (
                  <span className="text-xs text-muted" role="status">
                    {bulkBusy
                      ? `Signing off ${progress.done} of ${progress.total}…`
                      : `Completed ${progress.done - failures.length} of ${progress.total}.`}
                  </span>
                )}
              </div>
            </>
          )}
          {failures.length > 0 && (
            <div className="flex flex-col gap-2 border-t border-line pt-2">
              <p className="text-xs font-medium text-bad">
                {t("signOff.failed", { count: failures.length })}
              </p>
              <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
                {failures.map((f) => (
                  <li key={f.item.key}>
                    <span className="font-medium text-ink">{breakLabel(f.item.type)}</span> ({f.item.key}):{" "}
                    {f.message}
                  </li>
                ))}
              </ul>
              <div>
                <Button
                  type="button"
                  busy={bulkBusy}
                  onClick={() =>
                    void runBulk(
                      lastStatus,
                      failures.map((f) => f.item),
                    )
                  }
                >
                  Retry {failures.length} failed
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
      <TableWrap>
        <table className="tbl">
          <thead>
            <tr>
              <th className="w-8">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={toggleAll}
                  disabled={visibleBreaks.length === 0 || bulkBusy}
                  aria-label="Select all visible breaks"
                />
              </th>
              <th>Break</th>
              <th>Subject</th>
              {!control && <th className="r">{distribution ? "Expected" : "Chain"}</th>}
              {!control && <th className="r">{distribution ? "Observed" : "Register"}</th>}
              {!control && (
                <th className="r" aria-sort={ariaSort("difference")}>
                  <button type="button" className="font-medium hover:underline" onClick={() => toggleSort("difference")}>
                    Difference{sortArrow("difference")}
                  </button>
                </th>
              )}
              {firstSeen && (
                <th aria-sort={ariaSort("firstSeen")}>
                  <button
                    type="button"
                    title="Sort by age"
                    className="font-medium hover:underline"
                    onClick={() => toggleSort("firstSeen")}
                  >
                    First seen{sortArrow("firstSeen")}
                  </button>
                </th>
              )}
              <th aria-sort={ariaSort("severity")}>
                <button type="button" className="font-medium hover:underline" onClick={() => toggleSort("severity")}>
                  Severity{sortArrow("severity")}
                </button>
              </th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {visibleBreaks.map((b) => (
              <BreakRow
                key={b.key}
                assetId={assetId}
                item={b}
                control={control}
                firstSeen={firstSeen}
                age={breakAgeDays(b.firstSeen, asOf)}
                ageThresholds={ageThresholds}
                selected={selectedKeys.has(b.key)}
                onToggleSelect={() => toggleOne(b.key)}
                selectDisabled={bulkBusy}
                expanded={open === b.key}
                onToggle={() => setOpen(open === b.key ? null : b.key)}
                onDone={() => {
                  setOpen(null);
                  onChange();
                }}
              />
            ))}
          </tbody>
        </table>
      </TableWrap>
    </div>
  );
}

function BreakRow(props: {
  assetId: string;
  item: Break;
  control: boolean;
  firstSeen: boolean;
  age: number | null;
  ageThresholds: AgeThresholds;
  selected: boolean;
  onToggleSelect: () => void;
  selectDisabled: boolean;
  expanded: boolean;
  onToggle: () => void;
  onDone: () => void;
}) {
  const { item: b, control, age } = props;
  return (
    <>
      <tr>
        <td className="w-8">
          <input
            type="checkbox"
            checked={props.selected}
            onChange={props.onToggleSelect}
            disabled={props.selectDisabled}
            aria-label={`Select ${breakLabel(b.type)}`}
          />
        </td>
        <td className="font-medium">{breakLabel(b.type)}</td>
        <td>
          <div className="flex flex-col gap-0.5">
            {b.address ? (
              <Addr value={b.address} />
            ) : b.ref ? (
              <span className="num">{b.ref}</span>
            ) : b.holderIds?.length ? (
              <span className="num">{b.holderIds.join(", ")}</span>
            ) : (
              <span className="text-muted">Whole asset</span>
            )}
            {b.address && b.holderIds && b.holderIds.length > 0 && (
              <span className="text-xs text-muted">{b.holderIds.join(", ")}</span>
            )}
            {b.address && b.ref && <span className="num text-xs text-muted">{b.ref}</span>}
            <Tx hash={b.txHash} />
          </div>
        </td>
        {!control && (
          <td className="r">
            <Units value={b.expected ?? b.chainUnits} />
          </td>
        )}
        {!control && (
          <td className="r">
            <Units value={b.observed ?? b.registerUnits} />
          </td>
        )}
        {!control && (
          <td className="r">
            <Units value={b.difference} signed />
          </td>
        )}
        {props.firstSeen && (
          <td className="whitespace-nowrap text-[13px] text-muted">
            {b.firstSeen && (
              <span className="inline-flex items-center gap-2">
                <span>{b.firstSeen.slice(0, 10)}</span>
                {age !== null && <Badge tone={ageTone(age, props.ageThresholds)}>{age}d</Badge>}
              </span>
            )}
          </td>
        )}
        <td>
          <SeverityBadge severity={b.severity} />
        </td>
        <td>
          <StatusBadge status={b.status} />
        </td>
        <td className="r">
          <Button onClick={props.onToggle} aria-expanded={props.expanded}>
            {props.expanded ? "Close" : "Review"}
          </Button>
        </td>
      </tr>
      {props.expanded && (
        <tr>
          <td colSpan={6 + (control ? 0 : 3) + (props.firstSeen ? 1 : 0)} className="!p-0">
            <SignOff assetId={props.assetId} item={b} onDone={props.onDone} />
          </td>
        </tr>
      )}
    </>
  );
}
