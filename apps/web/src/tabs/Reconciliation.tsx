import { WarningList } from "../WarningList";
import { RunTrends } from "../charts";
import { useEffect, useRef, useState } from "react";
import {
  api,
  type AssetSummary,
  type Issue,
  type JournalImport,
  type JournalPage,
  type JournalRow,
  type MovementMatch,
  type RegisterFile,
  type Run,
  type RunSummary,
} from "../api";
import { BreakTable, MissingBreakNotice } from "../breaks";
import { useRouteQuery } from "../route";
import {
  Addr,
  Badge,
  Button,
  CsvPreview,
  Empty,
  ErrorNote,
  Field,
  Figures,
  IssueList,
  LOCAL_TIME_HINT,
  Notice,
  Section,
  Skeleton,
  StatusBadge,
  TableWrap,
  TemplateLink,
  Tx,
  Units,
  inputClass,
  localToIso,
  formatFileSize,
  readFile,
  useAction,
  useLoad,
  when,
} from "../ui";

export async function sha256Utf8(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function findDuplicateRegister(digest: string, registers: RegisterFile[]): RegisterFile | undefined {
  const target = digest.toLowerCase();
  return registers.find((r) => r.sha256.toLowerCase() === target);
}

const HOLDER_ID_ALIASES = new Set(["holder_id", "holderid", "investor_id", "shareholder_id", "id"]);
const UNITS_ALIASES = new Set(["units", "balance", "shares", "quantity", "amount"]);
const CONCORD_FIELDS = [
  { key: "holder_id", label: "Holder ID", required: true },
  { key: "units", label: "Units", required: true },
  { key: "holder_name", label: "Holder name", required: false },
  { key: "account", label: "Stellar account", required: false },
  { key: "status", label: "Status", required: false },
] as const;

function parseFirstCsvRow(text: string): string[] {
  const line = text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out.filter((h) => h.length > 0);
}

function headersNeedMapping(headers: string[]): boolean {
  const norm = headers.map((h) =>
    h
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_"),
  );
  const hasId = norm.some((h) => HOLDER_ID_ALIASES.has(h));
  const hasUnits = norm.some((h) => UNITS_ALIASES.has(h));
  return !(hasId && hasUnits);
}

function rewriteCsvHeaders(csv: string, headers: string[], mapping: Record<string, string>): string {
  const reverse = new Map<string, string>();
  for (const [concordField, sourceHeader] of Object.entries(mapping)) {
    if (sourceHeader) reverse.set(sourceHeader, concordField);
  }
  const rewritten = headers.map((h) => reverse.get(h) ?? h).join(",");
  const nl = csv.indexOf("\n");
  if (nl === -1) return rewritten;
  const lineEnd = nl > 0 && csv[nl - 1] === "\r" ? "\r\n" : "\n";
  return rewritten + lineEnd + csv.slice(nl + 1);
}

function loadSavedMapping(assetId: string): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(`concord:csv-map:${assetId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function saveMapping(assetId: string, mapping: Record<string, string>): void {
  try {
    window.localStorage.setItem(`concord:csv-map:${assetId}`, JSON.stringify(mapping));
  } catch {
    // Storage unavailable (private browsing / quota); ignore safely.
  }
}

function nowLocal(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function Imports({
  asset,
  hasRuns,
  registers = [],
  runs = [],
  onSelectRun,
  latestRegisterId,
  onJournal,
  onDone,
}: {
  asset: AssetSummary;
  hasRuns: boolean;
  registers?: RegisterFile[];
  runs?: RunSummary[];
  onSelectRun?: (runId: number) => void;
  latestRegisterId?: number | undefined;
  onJournal: (out: JournalImport) => void;
  onDone: (runId?: number) => void;
}) {
  const register = useRef<HTMLInputElement>(null);
  const journal = useRef<HTMLInputElement>(null);
  const [asOf, setAsOf] = useState(nowLocal);
  const [duplicate, setDuplicate] = useState<RegisterFile | undefined>();
  const [regFile, setRegFile] = useState<{ name: string; size: number }>();
  const [jrFile, setJrFile] = useState<{ name: string; size: number }>();
  const [regPreviewCsv, setRegPreviewCsv] = useState<string>();
  const [jrPreviewCsv, setJrPreviewCsv] = useState<string>();
  const [detectedHeaders, setDetectedHeaders] = useState<string[]>([]);
  const [needsMap, setNeedsMap] = useState(false);
  const [colMap, setColMap] = useState<Record<string, string>>({});
  const [rememberMap, setRememberMap] = useState(true);
  const [rerunAfterJournal, setRerunAfterJournal] = useState(hasRuns && latestRegisterId !== undefined);
  const [rerunError, setRerunError] = useState<string>();
  const reg = useAction();
  const jr = useAction();
  const [journalNote, setJournalNote] = useState<string>();
  const [journalIssues, setJournalIssues] = useState<Issue[]>([]);

  const matchingRun = duplicate ? runs.find((r) => r.asOf === duplicate.asOf) : undefined;

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void reg.run(async () => {
            let csv = await readFile(register.current?.files?.[0]);
            if (needsMap) {
              if (!colMap.holder_id || !colMap.units) {
                throw new Error("Map both Holder ID and Units columns before importing.");
              }
              csv = rewriteCsvHeaders(csv, detectedHeaders, colMap);
              if (rememberMap) saveMapping(asset.id, colMap);
            }
            const out = await api<{ run: Run | null }>(`/assets/${asset.id}/registers`, {
              body: { csv, asOf: localToIso(asOf), source: register.current?.files?.[0]?.name },
            });
            setDuplicate(undefined);
            setNeedsMap(false);
            setDetectedHeaders([]);
            onDone(out.run?.id);
          });
        }}
      >
        <Field
          label="Register export"
          hint="CSV with holder_id and units. Optional: holder_name, account (the holder's Stellar address) and status (active or frozen)."
        >
          <input
            ref={register}
            type="file"
            accept=".csv,text/csv"
            className={`${inputClass} py-1`}
            onChange={(e) => {
              const f = e.target.files?.[0];
              setRegFile(f ? { name: f.name, size: f.size } : undefined);
              setRegPreviewCsv(undefined);
              if (f)
                void readFile(f)
                  .then(setRegPreviewCsv)
                  .catch(() => setRegPreviewCsv(undefined));
              setNeedsMap(false);
              setDetectedHeaders([]);
              if (f)
                void readFile(f)
                  .then((text) => {
                    const headers = parseFirstCsvRow(text);
                    if (headers.length > 0 && headersNeedMapping(headers)) {
                      setDetectedHeaders(headers);
                      setNeedsMap(true);
                      const saved = loadSavedMapping(asset.id);
                      const initial: Record<string, string> = {};
                      for (const field of CONCORD_FIELDS) {
                        if (saved[field.key] && headers.includes(saved[field.key]!)) {
                          initial[field.key] = saved[field.key]!;
                        }
                      }
                      setColMap(initial);
                    }
                  })
                  .catch(() => setNeedsMap(false));
              setDuplicate(undefined);
              if (!f || registers.length === 0) return;
              void readFile(f)
                .then((text) => sha256Utf8(text))
                .then((digest) => setDuplicate(findDuplicateRegister(digest, registers)))
                .catch(() => setDuplicate(undefined));
            }}
          />
          {regFile && (
            <span className="text-xs text-muted">
              {regFile.name} ({formatFileSize(regFile.size)})
            </span>
          )}
        </Field>
        {duplicate && (
          <div role="status" className="flex flex-col gap-2 rounded border border-warn bg-sunken p-3 text-[13px]">
            <p className="text-warn">
              Already imported as of {when(duplicate.asOf)}
              {duplicate.source ? ` (${duplicate.source})` : ""}.
            </p>
            <div className="flex flex-wrap gap-2">
              {matchingRun && onSelectRun && (
                <Button
                  type="button"
                  onClick={() => {
                    onSelectRun(matchingRun.id);
                    setDuplicate(undefined);
                  }}
                >
                  Open existing run
                </Button>
              )}
              <Button type="button" onClick={() => setDuplicate(undefined)}>
                Continue anyway
              </Button>
            </div>
          </div>
        )}
        {regPreviewCsv && <CsvPreview kind="register" csv={regPreviewCsv} decimals={asset.decimals} />}
        {needsMap && (
          <div className="flex flex-col gap-2 rounded border border-line bg-sunken p-3 text-[13px]">
            <p className="font-medium">Map CSV columns</p>
            <p className="text-xs text-muted">
              This file's headers do not match Concord's default names. Choose which column corresponds to each field.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {CONCORD_FIELDS.map((field) => (
                <Field key={field.key} label={`${field.label}${field.required ? " *" : ""}`}>
                  <select
                    value={colMap[field.key] ?? ""}
                    onChange={(e) => setColMap((prev) => ({ ...prev, [field.key]: e.target.value }))}
                    className={inputClass}
                    required={field.required}
                  >
                    <option value="">— Not mapped —</option>
                    {detectedHeaders.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
            <label className="flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={rememberMap} onChange={(e) => setRememberMap(e.target.checked)} />
              Remember this mapping for {asset.code} in this browser
            </label>
          </div>
        )}
        <TemplateLink kind="register" />
        <Field label="Register as of" hint={`Chain holdings are taken at this instant. ${LOCAL_TIME_HINT}`}>
          <input
            type="datetime-local"
            value={asOf}
            onChange={(e) => setAsOf(e.target.value)}
            className={inputClass}
            required
          />
        </Field>
        {reg.error && <ErrorNote message={reg.error} />}
        <div>
          <Button variant="primary" busy={reg.busy} type="submit">
            {reg.busy ? "Reconciling" : "Import and reconcile"}
          </Button>
        </div>
      </form>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setRerunError(undefined);
          void jr.run(async () => {
            const csv = await readFile(journal.current?.files?.[0]);
            const out = await api<JournalImport>(`/assets/${asset.id}/journal`, {
              body: { csv },
            });
            setJournalIssues(out.issues);
            onJournal(out);
            if (rerunAfterJournal && latestRegisterId !== undefined) {
              setJournalNote(`${out.entries} ${out.entries === 1 ? "entry" : "entries"} loaded.`);
              try {
                const newRun = await api<Run>(`/assets/${asset.id}/reconciliations`, {
                  method: "POST",
                  body: { registerId: latestRegisterId },
                });
                onDone(newRun.id);
              } catch (err) {
                setRerunError(
                  `Journal imported, but re-running reconciliation failed: ${err instanceof Error ? err.message : String(err)}`,
                );
              }
              return;
            }
            setJournalNote(
              `${out.entries} ${out.entries === 1 ? "entry" : "entries"} loaded. ${
                hasRuns
                  ? "Re-run the reconciliation to match them against the chain."
                  : "They are matched when a register is reconciled."
              }`,
            );
          });
        }}
      >
        <Field
          label="Transaction journal (optional)"
          hint="CSV with ref, date, type (issue, transfer, redeem or clawback) and units. Optional: from_account, to_account, tx_hash. Enables movement matching."
        >
          <input
            ref={journal}
            type="file"
            accept=".csv,text/csv"
            className={`${inputClass} py-1`}
            onChange={(e) => {
              const f = e.target.files?.[0];
              setJrFile(f ? { name: f.name, size: f.size } : undefined);
              setJrPreviewCsv(undefined);
              if (f)
                void readFile(f)
                  .then(setJrPreviewCsv)
                  .catch(() => setJrPreviewCsv(undefined));
            }}
          />
          {jrFile && (
            <span className="text-xs text-muted">
              {jrFile.name} ({formatFileSize(jrFile.size)})
            </span>
          )}
        </Field>
        {jrPreviewCsv && <CsvPreview kind="journal" csv={jrPreviewCsv} decimals={asset.decimals} />}
        <TemplateLink kind="journal" />
        {hasRuns && latestRegisterId !== undefined && (
          <label className="flex items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              checked={rerunAfterJournal}
              onChange={(e) => setRerunAfterJournal(e.target.checked)}
            />
            Re-run reconciliation on the latest register after import
          </label>
        )}
        {jr.error && <ErrorNote message={jr.error} />}
        {journalNote && (
          <p role="status" className="text-[13px] text-muted">
            {journalNote}
          </p>
        )}
        {rerunError && <ErrorNote message={rerunError} />}
        <IssueList issues={journalIssues} what="journal" />
        <div>
          <Button busy={jr.busy} type="submit">
            {rerunAfterJournal && latestRegisterId !== undefined ? "Import journal and re-run" : "Import journal"}
          </Button>
        </div>
      </form>
    </div>
  );
}

const JOURNAL_PAGE = 100;
/** The most entries the server returns at once. */
const JOURNAL_PAGE_MAX = 1000;
const JOURNAL_TYPES: Record<JournalRow["type"], string> = {
  issue: "Issue",
  transfer: "Transfer",
  redeem: "Redeem",
  clawback: "Clawback",
};
const RERUN_WARNING = "Past reconciliations do not change. Re-run the reconciliation afterwards to see the effect.";

const entries = (n: number) => `${n} ${n === 1 ? "entry" : "entries"}`;

/**
 * The journal entries loaded for the asset. Read only once opened, and again whenever `version`
 * changes, which is how an import or a new run shows up without a reload.
 */
function Journal({
  assetId,
  version,
  lastImport,
  onChange,
}: {
  assetId: string;
  version: string;
  lastImport: JournalImport | undefined;
  onChange: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<JournalPage>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  /** The ref being confirmed, or "all" for the whole journal. An object, since a ref can be any text. */
  const [confirming, setConfirming] = useState<{ ref: string } | "all">();
  /** What was just deleted. Dropped by the next import, which may have put the entries back. */
  const [note, setNote] = useState<{ text: string; since: JournalImport | undefined }>();
  const remove = useAction();
  // Only the latest request may write to the list; a slow earlier one would otherwise overwrite it.
  const latest = useRef(0);

  const load = async (before?: string) => {
    const request = ++latest.current;
    setLoading(true);
    try {
      // A refresh asks for as many rows as are on screen, so deleting one far down does not lose the place.
      const limit = before
        ? JOURNAL_PAGE
        : Math.min(Math.max(page?.entries.length ?? 0, JOURNAL_PAGE), JOURNAL_PAGE_MAX);
      const q = new URLSearchParams({ limit: String(limit) });
      if (before) q.set("before", before);
      const next = await api<JournalPage>(`/assets/${assetId}/journal?${q}`);
      if (request !== latest.current) return;
      setPage((prev) => (before && prev ? { ...next, entries: [...prev.entries, ...next.entries] } : next));
      setError(undefined);
    } catch (e) {
      if (request === latest.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (request === latest.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (open) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load is recreated on each render; opening or a new version reads the list again
  }, [open, assetId, version]);

  const erase = (path: string, done: string) =>
    void remove.run(async () => {
      await api(path, { method: "DELETE" });
      setConfirming(undefined);
      setNote({ text: `${done} Re-run the reconciliation to see the effect.`, since: lastImport });
      onChange();
    });

  const rows = page?.entries ?? [];
  return (
    <Section
      title={page ? `Journal entries (${page.total})` : "Journal entries"}
      aside={
        <Button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={`${open ? "Hide" : "Show"} journal entries`}
        >
          {open ? "Hide" : "Show"}
        </Button>
      }
    >
      {lastImport && (
        <p className="text-[13px] text-muted">
          Last import: {entries(lastImport.entries)} loaded, {lastImport.replaced} overwritten.
        </p>
      )}
      {open && (
        <>
          {error && <ErrorNote message={error} />}
          {error && !page && (
            <div>
              <Button onClick={() => void load()}>Try again</Button>
            </div>
          )}
          {remove.error && <ErrorNote message={remove.error} />}
          {note && note.since === lastImport && (
            <p role="status" className="text-[13px] text-muted">
              {note.text}
            </p>
          )}
          {!page && loading && <Skeleton rows={3} />}
          {page && page.total === 0 && (
            <p className="text-[13px] text-muted">
              No journal entries loaded. Import a transaction journal to match movements.
            </p>
          )}
          {page && page.total > 0 && (
            <>
              <TableWrap>
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Ref</th>
                      <th>Date</th>
                      <th>Type</th>
                      <th className="r">Units</th>
                      <th>From</th>
                      <th>To</th>
                      <th>Transaction</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((e) => (
                      <tr key={e.ref}>
                        <td className="num font-medium">{e.ref}</td>
                        <td className="whitespace-nowrap text-[13px] text-muted">{when(e.date)}</td>
                        <td>{JOURNAL_TYPES[e.type] ?? e.type}</td>
                        <td className="r">
                          <Units value={e.units} />
                        </td>
                        <td>
                          <Addr value={e.from} />
                        </td>
                        <td>
                          <Addr value={e.to} />
                        </td>
                        <td>{e.txHash ? <Tx hash={e.txHash} /> : <span className="text-muted">none</span>}</td>
                        <td>
                          {e.status === null ? (
                            <span className="text-[13px] text-muted">Not checked</span>
                          ) : (
                            <Badge tone={e.status === "matched" ? "ok" : "warn"}>
                              {e.status === "matched" ? "Matched" : "Unmatched"}
                            </Badge>
                          )}
                        </td>
                        <td className="r">
                          {typeof confirming === "object" && confirming.ref === e.ref ? (
                            <div className="flex flex-col items-end gap-1">
                              <span className="inline-flex gap-2">
                                <Button
                                  variant="danger"
                                  busy={remove.busy}
                                  onClick={() =>
                                    erase(
                                      `/assets/${assetId}/journal/${encodeURIComponent(e.ref)}`,
                                      `Entry ${e.ref} deleted.`,
                                    )
                                  }
                                >
                                  Delete entry
                                </Button>
                                <Button onClick={() => setConfirming(undefined)}>Keep</Button>
                              </span>
                              <span className="min-w-[24ch] whitespace-normal text-xs text-muted">{RERUN_WARNING}</span>
                            </div>
                          ) : (
                            <Button
                              aria-label={`Delete ${e.ref}`}
                              disabled={remove.busy}
                              onClick={() => setConfirming({ ref: e.ref })}
                            >
                              Delete
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
              <p className="text-xs text-muted">
                Status is from the latest reconciliation. Entries imported after it show as unmatched until you re-run
                it.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {rows.length < page.total && (
                  <>
                    <Button busy={loading} onClick={() => void load(rows.at(-1)?.ref)}>
                      Load more
                    </Button>
                    <span className="text-xs text-muted">
                      Showing {rows.length} of {page.total}
                    </span>
                  </>
                )}
                {confirming === "all" ? (
                  <>
                    <Button
                      variant="danger"
                      busy={remove.busy}
                      onClick={() => erase(`/assets/${assetId}/journal`, "All journal entries deleted.")}
                    >
                      Delete {entries(page.total)}
                    </Button>
                    <Button onClick={() => setConfirming(undefined)}>Keep</Button>
                    <span className="text-xs text-muted">{RERUN_WARNING}</span>
                  </>
                ) : (
                  <Button disabled={remove.busy} onClick={() => setConfirming("all")}>
                    Delete all
                  </Button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </Section>
  );
}

/** Every register file imported for the asset, with the rows it turned away and a way to remove it. */
function Registers({ asset, files, onChange }: { asset: AssetSummary; files: RegisterFile[]; onChange: () => void }) {
  const [confirming, setConfirming] = useState<number>();
  const remove = useAction();
  if (files.length === 0) return null;
  return (
    <Section title="Imported registers">
      {remove.error && <ErrorNote message={remove.error} />}
      <TableWrap>
        <table className="tbl">
          <thead>
            <tr>
              <th>As of</th>
              <th>File</th>
              <th className="r">Positions</th>
              <th className="r">Rows not loaded</th>
              <th>Imported</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {files.map((f) => (
              <tr key={f.id}>
                <td className="whitespace-nowrap text-[13px]">{when(f.asOf)}</td>
                <td className="max-w-[28ch] truncate text-[13px]" title={f.source}>
                  {f.source}
                </td>
                <td className="r num">{f.positions}</td>
                <td className="r num" title={f.issues.map((i) => `line ${i.line}: ${i.message}`).join("\n")}>
                  {f.issues.length}
                </td>
                <td className="text-[13px] text-muted">
                  {f.importedAt.slice(0, 10)}
                  {f.importedBy ? ` by ${f.importedBy.replace(/ <.*>$/, "")}` : ""}
                </td>
                <td className="r">
                  {confirming === f.id ? (
                    <span className="inline-flex gap-2">
                      <Button
                        variant="danger"
                        busy={remove.busy}
                        onClick={() =>
                          void remove.run(async () => {
                            await api(`/assets/${asset.id}/registers/${f.id}`, { method: "DELETE" });
                            setConfirming(undefined);
                            onChange();
                          })
                        }
                      >
                        Delete with its runs
                      </Button>
                      <Button onClick={() => setConfirming(undefined)}>Keep</Button>
                    </span>
                  ) : (
                    <Button onClick={() => setConfirming(f.id)}>Delete</Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      <p className="text-xs text-muted">Deleting a register also deletes the reconciliations run against it.</p>
    </Section>
  );
}

type PositionSort = "address" | "chain" | "register" | "diff";

function numVal(v: string | null | undefined): number {
  if (!v) return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

const MATCHES_PAGE_SIZE = 100;

function MatchedMovements({ matches }: { matches: MovementMatch[] }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(matches.length / MATCHES_PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const slice = matches.slice(safePage * MATCHES_PAGE_SIZE, (safePage + 1) * MATCHES_PAGE_SIZE);

  return (
    <Section
      title={`Matched movements (${matches.length})`}
      aside={
        <Button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? "Hide" : "Show"}
        </Button>
      }
    >
      {open &&
        (matches.length === 0 ? (
          <p className="text-[13px] text-muted">No matched movements in this run.</p>
        ) : (
          <div className="flex flex-col gap-3">
            <TableWrap>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Journal ref</th>
                    <th>Ledger event</th>
                    <th>Transaction</th>
                    <th>Matched by</th>
                  </tr>
                </thead>
                <tbody>
                  {slice.map((m, idx) => (
                    <tr key={`${m.ref}-${m.eventId}-${idx}`}>
                      <td className="num font-medium">{m.ref}</td>
                      <td className="num text-[13px] text-muted">{m.eventId}</td>
                      <td>
                        <Tx hash={m.txHash} />
                      </td>
                      <td>
                        {m.by === "tx_hash" ? <Badge tone="ok">tx_hash</Badge> : <Badge tone="warn">attributes</Badge>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            {pageCount > 1 && (
              <div className="flex items-center justify-between gap-2 text-xs text-muted">
                <span>
                  Page {safePage + 1} of {pageCount}
                </span>
                <div className="flex gap-2">
                  <Button type="button" disabled={safePage === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
                    Previous
                  </Button>
                  <Button
                    type="button"
                    disabled={safePage >= pageCount - 1}
                    onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </div>
        ))}
    </Section>
  );
}

export function Reconciliation({ asset, onChange }: { asset: AssetSummary; onChange: () => void }) {
  const [query, setQuery] = useRouteQuery();
  const selected = query.get("run");
  const onlyBreaks = query.get("positions") !== "all";
  const onlyStatusMismatch = query.get("status") === "mismatch";
  const posQuery = query.get("q") ?? "";
  const [showImport, setShowImport] = useState(false);
  const [sortBy, setSortBy] = useState<PositionSort>("address");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [version, setVersion] = useState(0);
  const [journalVersion, setJournalVersion] = useState(0);
  // Kept here rather than in the import form, which closes when an import also re-runs.
  const [lastImport, setLastImport] = useState<JournalImport>();

  const toggleSort = (col: PositionSort) => {
    if (sortBy === col) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(col);
      setSortDir(col === "address" ? "asc" : "desc");
    }
  };
  // One read, in order: the list decides which run to show, so a run that was just deleted
  // along with its register is never asked for.
  const view = useLoad(async () => {
    const [list, registers] = await Promise.all([
      api<RunSummary[]>(`/assets/${asset.id}/reconciliations`),
      api<RegisterFile[]>(`/assets/${asset.id}/registers`),
    ]);
    const linked = list.find((x) => String(x.id) === selected);
    const id = (linked ?? list[0])?.id;
    const run = id === undefined ? undefined : await api<Run>(`/reconciliations/${id}`);
    return { list, registers, run, missing: selected && !linked ? selected : undefined };
  }, [asset.id, selected, version]);
  const rerun = useAction();
  // The break stays only while its run does. After a link to a missing run, the address still names
  // that run's break, which must not open in the run shown instead.
  const select = (id?: number, changes: Record<string, string | undefined> = {}) => {
    const same = id === view.data?.run?.id && (!selected || selected === String(id));
    setQuery({ run: id?.toString(), ...(same ? {} : { break: undefined }), ...changes });
  };
  const refresh = (id?: number) => {
    select(id);
    setShowImport(false);
    setVersion((v) => v + 1);
    onChange();
  };

  const journalImported = (out: JournalImport) => {
    setLastImport(out);
    setJournalVersion((v) => v + 1);
  };

  if (view.loading && !view.data) return <Skeleton rows={8} />;
  if (!view.data) {
    return (
      <div className="flex flex-col items-start gap-3">
        <ErrorNote message={view.error ?? "The reconciliations could not be loaded."} />
        <Button onClick={view.reload}>Try again</Button>
      </div>
    );
  }
  const { list, registers, run: r } = view.data;
  if (asset.state === "indexing") {
    return (
      <Empty title="Still reading the chain">
        A register can be reconciled once the asset's holdings are in. This page updates on its own.
      </Empty>
    );
  }
  const journal = (
    <Journal
      key={asset.id}
      assetId={asset.id}
      // The newest run decides each entry's status, so a new one reads the list again too.
      version={`${journalVersion}:${list[0]?.id ?? ""}:${version}`}
      lastImport={lastImport}
      onChange={() => setJournalVersion((v) => v + 1)}
    />
  );
  if (list.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        <Empty title="No register imported yet">
          Export the register from your transfer-agent system as CSV and import it below. Concord compares it with
          on-chain holdings at the as-of time and lists every break.
        </Empty>
        <Imports asset={asset} hasRuns={false} onJournal={journalImported} onDone={refresh} />
        {journal}
      </div>
    );
  }

  // A filter describes the run it was set on, so the address names both.
  const filter = (changes: Record<string, string | undefined>) => select(r?.id, changes);

  // Rows the selected run's register file had turned away, kept with the file itself.
  const issues: Issue[] = registers.find((f) => f.id === r?.registerId)?.issues ?? [];
  const q = posQuery.trim().toLowerCase();
  const lines = (r ? r.lines : [])
    .filter((l) => !onlyBreaks || !l.matched)
    .filter(
      (l) => !onlyStatusMismatch || Boolean(l.chainStatus && l.registerStatus && l.chainStatus !== l.registerStatus),
    )
    .filter((l) => !q || l.address.toLowerCase().includes(q) || l.holderIds.some((h) => h.toLowerCase().includes(q)))
    .slice()
    .sort((a, b) => {
      let cmp = 0;
      if (sortBy === "address") cmp = a.address.localeCompare(b.address);
      else if (sortBy === "chain") cmp = numVal(a.chainUnits) - numVal(b.chainUnits);
      else if (sortBy === "register") cmp = numVal(a.registerUnits) - numVal(b.registerUnits);
      else cmp = Math.abs(numVal(a.difference)) - Math.abs(numVal(b.difference));
      if (cmp === 0) cmp = a.address.localeCompare(b.address);
      return sortDir === "asc" ? cmp : -cmp;
    });
  const sortArrow = (col: PositionSort) => (sortBy === col ? (sortDir === "asc" ? " ↑" : " ↓") : "");
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field label="Reconciliation">
          <select
            value={r?.id ?? ""}
            onChange={(e) => select(Number(e.target.value))}
            className={`${inputClass} min-w-[280px]`}
          >
            {list.map((x) => (
              <option key={x.id} value={x.id}>
                {when(x.asOf)} · {x.status === "clean" ? "clean" : `${x.openBreaks} open`}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex gap-2">
          <Button
            busy={rerun.busy}
            onClick={() =>
              void rerun.run(async () => {
                const out = await api<Run>(`/assets/${asset.id}/reconciliations`, {
                  body: r ? { registerId: r.registerId } : {},
                });
                refresh(out.id);
              })
            }
          >
            Re-run
          </Button>
          <Button variant="primary" onClick={() => setShowImport(!showImport)}>
            {showImport ? "Close import" : "Import register"}
          </Button>
        </div>
      </div>
      {rerun.error && <ErrorNote message={rerun.error} />}
      {showImport && (
        <Imports
          asset={asset}
          hasRuns
          registers={registers}
          runs={list}
          onSelectRun={(id) => {
            select(id);
            setShowImport(false);
          }}
          latestRegisterId={registers[0]?.id}
          onJournal={journalImported}
          onDone={refresh}
        />
      )}
      <IssueList issues={issues} what="register" />

      {view.data.missing && view.data.missing === selected && (
        <Notice>The reconciliation this link points to was not found. The latest one is shown instead.</Notice>
      )}
      {view.error && <ErrorNote message={`Showing what was last loaded. ${view.error}`} />}
      {r && (
        <>
          <WarningList warnings={r.warnings} />
          <Figures
            items={[
              { label: "Result", value: <StatusBadge status={r.status} /> },
              { label: "Units on chain", value: <Units value={r.summary.chainSupply} /> },
              { label: "Units on register", value: <Units value={r.summary.registerTotal} /> },
              {
                label: "Supply difference",
                value: <Units value={r.summary.supplyDifference} signed />,
                ...(r.summary.supplyDifference === "0" ? {} : { tone: "bad" as const }),
              },
              { label: "Positions matched", value: `${r.summary.matchedLines} of ${r.summary.lines}` },
              {
                label: "Open breaks",
                value: r.openBreaks,
                tone: r.openBreaks > 0 ? ("bad" as const) : ("ok" as const),
              },
            ]}
          />

          <Section
            title="Breaks"
            aside={
              <span className="text-xs text-muted">
                Chain ledger {r.chainLedger}
                {r.movement
                  ? `, ${r.movement.matched} of ${r.movement.entries} journal entries matched`
                  : ", no journal loaded"}
              </span>
            }
          >
            {r.breaks.length === 0 ? (
              <>
                <MissingBreakNotice breaks={[]} link={{ run: String(r.id) }} />
                <Empty title="The books agree">Every register position matches the chain at {when(r.asOf)}.</Empty>
              </>
            ) : (
              <BreakTable
                key={r.id}
                assetId={asset.id}
                breaks={r.breaks}
                asOf={r.asOf}
                link={{ run: String(r.id) }}
                onChange={refresh.bind(null, r.id)}
              />
            )}
          </Section>

          {r.movement && <MatchedMovements matches={r.movement.matches ?? []} />}

          <RunTrends runs={list} />

          <Section
            title="Positions"
            aside={
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="search"
                  value={posQuery}
                  onChange={(e) => filter({ q: e.target.value })}
                  placeholder="Search address or holder ID…"
                  aria-label="Search positions"
                  className={`${inputClass} w-56`}
                />
                <label className="flex items-center gap-2 text-[13px]">
                  <input
                    type="checkbox"
                    checked={onlyBreaks}
                    onChange={(e) => filter({ positions: e.target.checked ? undefined : "all" })}
                  />
                  Only unmatched
                </label>
                <label className="flex items-center gap-2 text-[13px]">
                  <input
                    type="checkbox"
                    checked={onlyStatusMismatch}
                    onChange={(e) => filter({ status: e.target.checked ? "mismatch" : undefined })}
                  />
                  Status mismatch
                </label>
              </div>
            }
          >
            {lines.length === 0 ? (
              <p className="text-[13px] text-muted">
                {onlyBreaks && !onlyStatusMismatch && !q ? "No unmatched positions." : "No matching positions."}
              </p>
            ) : (
              <TableWrap>
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>
                        <button
                          type="button"
                          className="font-medium hover:underline"
                          onClick={() => toggleSort("address")}
                        >
                          Address{sortArrow("address")}
                        </button>
                      </th>
                      <th>Register holders</th>
                      <th className="r">
                        <button
                          type="button"
                          className="font-medium hover:underline"
                          onClick={() => toggleSort("chain")}
                        >
                          Chain{sortArrow("chain")}
                        </button>
                      </th>
                      <th className="r">
                        <button
                          type="button"
                          className="font-medium hover:underline"
                          onClick={() => toggleSort("register")}
                        >
                          Register{sortArrow("register")}
                        </button>
                      </th>
                      <th className="r">
                        <button
                          type="button"
                          className="font-medium hover:underline"
                          onClick={() => toggleSort("diff")}
                        >
                          Difference{sortArrow("diff")}
                        </button>
                      </th>
                      <th>Chain status</th>
                      <th>Register status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.address}>
                        <td>
                          <Addr value={l.address} />
                        </td>
                        <td className="text-[13px]">
                          {l.holderIds.join(", ") || <span className="text-muted">none</span>}
                        </td>
                        <td className="r">
                          <Units value={l.chainUnits} />
                        </td>
                        <td className="r">
                          <Units value={l.registerUnits} />
                        </td>
                        <td className="r">
                          <Units value={l.difference} signed />
                        </td>
                        <td>{l.chainStatus && <StatusBadge status={l.chainStatus} />}</td>
                        <td>{l.registerStatus && <StatusBadge status={l.registerStatus} />}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
            <p className="num break-all text-xs text-muted">Register file sha256 {r.registerSha256}</p>
          </Section>
        </>
      )}
      {journal}
      <Registers asset={asset} files={registers} onChange={() => refresh()} />
    </div>
  );
}
