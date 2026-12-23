import { WarningList } from "../WarningList";
import { useState } from "react";
import { api, type Action, type AssetSummary } from "../api";
import { BreakTable, MissingBreakNotice } from "../breaks";
import { clearDraft, draftKey, readDraft, useKeepDraft } from "../drafts";
import { useRouteQuery } from "../route";
import {
  Addr,
  Button,
  Empty,
  ErrorNote,
  Field,
  Figures,
  LOCAL_TIME_HINT,
  Notice,
  Section,
  Skeleton,
  StatusBadge,
  TableWrap,
  Tx,
  Units,
  inputClass,
  localToIso,
  useAction,
  useLoad,
  when,
} from "../ui";

interface ActionPreviewResult {
  holderCount: number;
  expectedTotal: string;
  flowAsset?: { code: string };
  usingCurrentHoldings?: boolean;
  lines: Array<{ address: string; basis: string; expected: string }>;
}

export interface NewActionErrors {
  record?: string;
  until?: string;
  rate?: string;
  payer?: string;
  num?: string;
  den?: string;
}

const STRKEY_RE = /^(?:[GC][A-Z2-7]{55}|M[A-Z2-7]{68})$/;
const POSITIVE_DECIMAL_RE = /^\d+(\.\d+)?$/;
const POSITIVE_INT_RE = /^[1-9]\d*$/;

export function validateNewAction(input: {
  type: Action["type"];
  record: string;
  until: string;
  rate: string;
  payer: string;
  num: string;
  den: string;
}): NewActionErrors {
  const errors: NewActionErrors = {};
  const recMs = input.record ? Date.parse(input.record) : Number.NaN;
  if (Number.isNaN(recMs)) {
    errors.record = "Enter a valid record time.";
  }
  if (input.until.trim()) {
    const untilMs = Date.parse(input.until);
    if (Number.isNaN(untilMs)) {
      errors.until = "Enter a valid execution window end time.";
    } else if (!Number.isNaN(recMs) && untilMs <= recMs) {
      errors.until = "Execution window end must be after the record time.";
    }
  }
  if (input.type === "dividend") {
    const r = input.rate.trim();
    if (!POSITIVE_DECIMAL_RE.test(r) || Number(r) <= 0) {
      errors.rate = "Rate per unit must be a positive decimal number (for example 0.05).";
    }
    const p = input.payer.trim();
    if (p && !STRKEY_RE.test(p)) {
      errors.payer = "Paying agent must be a valid Stellar G, C, or M address.";
    }
  } else {
    if (!POSITIVE_INT_RE.test(input.num.trim())) {
      errors.num = "Must be a positive whole number.";
    }
    if (!POSITIVE_INT_RE.test(input.den.trim())) {
      errors.den = "Must be a positive whole number.";
    }
  }
  return errors;
}

function isoToLocal(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Where the form's draft is kept: one for a new action on the asset, and one for each action being edited. */
const actionDraft = (assetId: string, action?: Action) =>
  draftKey("action", assetId, action ? String(action.id) : "new");

const ACTION_TYPES: readonly string[] = ["dividend", "split", "redemption"] satisfies Array<Action["type"]>;

function NewAction({
  asset,
  assets,
  initial,
  onDone,
  onCancel,
}: {
  asset: AssetSummary;
  assets: AssetSummary[];
  initial?: Action;
  onDone: (id: number) => void;
  onCancel?: () => void;
}) {
  const params = initial?.params ?? {};
  const text = (value: unknown, fallback = "") =>
    typeof value === "string" || typeof value === "number" ? String(value) : fallback;
  const original = {
    type: initial?.type ?? "dividend",
    label: initial?.label ?? "",
    record: isoToLocal(initial?.recordTime),
    until: isoToLocal(typeof params.windowTo === "string" ? params.windowTo : undefined),
    rate: text(params.ratePerUnit),
    payAsset: typeof params.payAsset === "string" ? params.payAsset : asset.id,
    payer: typeof params.payer === "string" ? params.payer : "",
    num: text(params.num, "2"),
    den: text(params.den, "1"),
  };
  const draft = actionDraft(asset.id, initial);
  const [start] = useState(() => {
    const kept = readDraft(draft);
    return kept && ACTION_TYPES.includes(kept.type ?? "") ? { ...original, ...kept } : original;
  });
  const [type, setType] = useState(start.type as Action["type"]);
  const [label, setLabel] = useState(start.label);
  const [record, setRecord] = useState(start.record);
  const [until, setUntil] = useState(start.until);
  const [rate, setRate] = useState(start.rate);
  const [payAsset, setPayAsset] = useState(start.payAsset);
  const [payer, setPayer] = useState(start.payer);
  const [num, setNum] = useState(start.num);
  const [den, setDen] = useState(start.den);
  const discardDraft = useKeepDraft(
    draft,
    { type, label, record, until, rate, payAsset, payer, num, den },
    original,
  );
  const [fieldErrors, setFieldErrors] = useState<NewActionErrors>({});
  const [previewData, setPreviewData] = useState<ActionPreviewResult>();
  const { busy, error, run } = useAction();
  const preview = useAction();

  const buildBody = () => {
    const body: Record<string, unknown> = { type, recordTime: localToIso(record) };
    if (label.trim()) body.label = label.trim();
    if (until) body.windowTo = localToIso(until);
    if (type === "dividend") {
      body.ratePerUnit = rate.trim();
      body.payAsset = payAsset;
      if (payer.trim()) body.payer = payer.trim();
    } else {
      body.num = num;
      body.den = den;
    }
    return body;
  };

  return (
    <form
      className="flex flex-col gap-4 rounded border border-line bg-surface p-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const errs = validateNewAction({ type, record, until, rate, payer, num, den });
        setFieldErrors(errs);
        if (Object.keys(errs).length > 0) return;
        void run(async () => {
          const body = buildBody();
          if (initial) {
            const updated = await api<Action>(`/actions/${initial.id}`, { method: "PATCH", body });
            discardDraft();
            onDone(updated.id ?? initial.id);
          } else {
            const created = await api<Action>(`/assets/${asset.id}/actions`, { method: "POST", body });
            discardDraft();
            onDone(created.id);
          }
        });
      }}
    >
      <p className="text-[13px]">
        Recording a dividend, split or redemption? The{" "}
        <a
          href="https://github.com/useconcord/concord/blob/main/docs/corporate-actions-guide.md"
          target="_blank"
          rel="noreferrer"
          className="font-medium text-accent hover:underline"
        >
          corporate actions guide
        </a>{" "}
        explains each field with worked examples.
      </p>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Type">
          <select
            value={type}
            onChange={(e) => {
              const next = e.target.value as Action["type"];
              setType(next);
              // A split defaults to two for one. A redemption cannot exceed the holding, so it defaults to all of it.
              setNum(next === "redemption" ? "1" : "2");
              setDen("1");
            }}
            className={inputClass}
          >
            <option value="dividend">Dividend or distribution</option>
            <option value="split">Split</option>
            <option value="redemption">Redemption</option>
          </select>
        </Field>
        <Field label="Record time" hint={`Holdings at this instant set the entitlement. ${LOCAL_TIME_HINT}`}>
          <input
            type="datetime-local"
            value={record}
            onChange={(e) => setRecord(e.target.value)}
            className={inputClass}
            required
          />
          {fieldErrors.record && <p className="text-xs text-bad">{fieldErrors.record}</p>}
        </Field>
        <Field label="Execution window ends" hint="Optional. Open-ended when empty.">
          <input
            type="datetime-local"
            value={until}
            onChange={(e) => setUntil(e.target.value)}
            className={inputClass}
          />
          {fieldErrors.until && <p className="text-xs text-bad">{fieldErrors.until}</p>}
        </Field>
      </div>
      {type === "dividend" ? (
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Rate per unit" hint="Pay-asset units per whole unit held.">
            <input
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              inputMode="decimal"
              className={`${inputClass} num`}
              required
            />
            {fieldErrors.rate && <p className="text-xs text-bad">{fieldErrors.rate}</p>}
          </Field>
          <Field label="Paid in" hint="A watched asset on the same network. The same asset means paid in kind.">
            <select value={payAsset} onChange={(e) => setPayAsset(e.target.value)} className={inputClass}>
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code}
                  {a.id === asset.id ? " (in kind)" : ""}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Paying agent address" hint="Empty counts mints of the pay asset.">
            <input
              value={payer}
              onChange={(e) => setPayer(e.target.value)}
              className={`${inputClass} num`}
              spellCheck={false}
            />
            {fieldErrors.payer && <p className="text-xs text-bad">{fieldErrors.payer}</p>}
          </Field>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          <Field
            label={type === "split" ? "New units" : "Units redeemed"}
            hint={type === "split" ? "2 for 1 is new 2, old 1." : "1 of 1 redeems in full."}
          >
            <input
              value={num}
              onChange={(e) => setNum(e.target.value)}
              inputMode="numeric"
              className={`${inputClass} num`}
              required
            />
            {fieldErrors.num && <p className="text-xs text-bad">{fieldErrors.num}</p>}
          </Field>
          <Field label={type === "split" ? "Old units" : "Out of"}>
            <input
              value={den}
              onChange={(e) => setDen(e.target.value)}
              inputMode="numeric"
              className={`${inputClass} num`}
              required
            />
            {fieldErrors.den && <p className="text-xs text-bad">{fieldErrors.den}</p>}
          </Field>
        </div>
      )}
      <Field label="Label" hint="Optional name for reports.">
        <input value={label} onChange={(e) => setLabel(e.target.value)} className={inputClass} />
      </Field>
      {error && <ErrorNote message={error} />}
      {preview.error && <ErrorNote message={preview.error} />}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" busy={busy} type="submit">
          {initial ? "Save and reconcile" : "Snapshot and reconcile"}
        </Button>
        {onCancel && (
          <Button type="button" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button
          type="button"
          busy={preview.busy}
          onClick={() => {
            setPreviewData(undefined);
            void preview.run(async () => {
              const res = await api<ActionPreviewResult>(`/assets/${asset.id}/actions/preview`, {
                method: "POST",
                body: buildBody(),
              });
              setPreviewData(res);
            });
          }}
        >
          Preview
        </Button>
      </div>
      {previewData && (
        <div className="flex flex-col gap-3 rounded border border-line bg-sunken p-3">
          {(previewData.usingCurrentHoldings || (record && Date.parse(record) > Date.now())) && (
            <Notice>
              The record time has not been reached yet; this preview uses current holdings and does not save the action.
            </Notice>
          )}
          <Figures
            items={[
              {
                label: `Total expected${previewData.flowAsset ? ` (${previewData.flowAsset.code})` : ""}`,
                value: <Units value={previewData.expectedTotal} />,
              },
              { label: "Holders", value: previewData.holderCount },
            ]}
          />
          {previewData.lines.length > 0 && (
            <div>
              <p className="mb-1.5 text-xs font-medium text-muted">Five largest entitlements (dry run — not saved)</p>
              <TableWrap>
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Holder</th>
                      <th className="r">Record holding</th>
                      <th className="r">Expected</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...previewData.lines]
                      .sort((a, b) => Number(b.expected) - Number(a.expected))
                      .slice(0, 5)
                      .map((l) => (
                        <tr key={l.address}>
                          <td>
                            <Addr value={l.address} />
                          </td>
                          <td className="r">
                            <Units value={l.basis} />
                          </td>
                          <td className="r">
                            <Units value={l.expected} />
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </TableWrap>
            </div>
          )}
        </div>
      )}
    </form>
  );
}

function SnapshotSection({ assetCode, action }: { assetCode: string; action: Action }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const snap = action.snapshot;
  if (!snap || action.state === "scheduled") return null;

  const holders = snap.holders ?? [];
  const q = search.trim().toLowerCase();
  const visible = holders.filter((h) => !q || h.address.toLowerCase().includes(q));

  const downloadSnapshotCsv = () => {
    const lines = ["address,units", ...visible.map((h) => `${h.address},${h.units}`)];
    const blob = new Blob([lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${assetCode}-action-${action.id}-snapshot-ledger-${snap.ledger}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <Section
      title={`Snapshot (${snap.holderCount} ${snap.holderCount === 1 ? "holder" : "holders"})`}
      aside={
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted">
            Ledger {snap.ledger} · {when(snap.takenAt)}
          </span>
          {holders.length > 0 && (
            <Button type="button" onClick={downloadSnapshotCsv}>
              Download CSV
            </Button>
          )}
          <Button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? "Hide" : "Show"}
          </Button>
        </div>
      }
    >
      {open &&
        (holders.length === 0 ? (
          <p className="text-[13px] text-muted">No snapshot holders recorded for this action.</p>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search address…"
                aria-label="Search snapshot holders"
                className={`${inputClass} w-64`}
              />
              <span className="text-xs text-muted">
                {visible.length} of {holders.length} holders
              </span>
            </div>
            <TableWrap>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Holder</th>
                    <th className="r">Units</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((h) => (
                    <tr key={h.address}>
                      <td>
                        <Addr value={h.address} />
                      </td>
                      <td className="r">
                        <Units value={h.units} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </div>
        ))}
    </Section>
  );
}

function ActionTerms({ action, assets }: { action: Action; assets: AssetSummary[] }) {
  const p = action.params ?? {};
  const str = (k: string) => (typeof p[k] === "string" || typeof p[k] === "number" ? String(p[k]) : undefined);
  const rows: Array<{ label: string; value: React.ReactNode }> = [];

  if (action.type === "dividend") {
    const rate = str("ratePerUnit");
    if (rate) rows.push({ label: "Rate per unit", value: <span className="num">{rate}</span> });
    const payAssetId = str("payAsset");
    const payAssetCode = action.result?.flowAsset.code ?? assets.find((a) => a.id === payAssetId)?.code ?? payAssetId;
    if (payAssetCode) rows.push({ label: "Pay asset", value: <span className="num">{payAssetCode}</span> });
    const payer = str("payer");
    if (payer) rows.push({ label: "Paying agent", value: <Addr value={payer} /> });
  } else {
    const num = str("num");
    const den = str("den");
    if (num && den) {
      rows.push({
        label: action.type === "split" ? "Split ratio" : "Redemption ratio",
        value: <span className="num">{action.type === "split" ? `${num} for ${den}` : `${num} of ${den}`}</span>,
      });
    }
  }

  const rounding = str("rounding");
  if (rounding) rows.push({ label: "Rounding", value: rounding });

  const windowTo = str("windowTo");
  rows.push({
    label: "Execution window",
    value: windowTo ? `${when(action.recordTime)} – ${when(windowTo)}` : `From ${when(action.recordTime)} (open-ended)`,
  });

  const excluded = Array.isArray(p.exclude)
    ? p.exclude.filter((x): x is string => typeof x === "string" && x.length > 0)
    : Array.isArray(p.excluded)
      ? p.excluded.filter((x): x is string => typeof x === "string" && x.length > 0)
      : [];
  if (excluded.length > 0) {
    rows.push({
      label: "Excluded addresses",
      value: (
        <span className="flex flex-wrap gap-2">
          {excluded.map((addr) => (
            <Addr key={addr} value={addr} />
          ))}
        </span>
      ),
    });
  }

  if (rows.length === 0) return null;
  return (
    <dl className="grid max-w-2xl grid-cols-[150px_1fr] gap-x-4 gap-y-1.5 rounded border border-line bg-surface p-3 text-[13px]">
      {rows.map((r) => (
        <div key={r.label} className="contents">
          <dt className="text-muted">{r.label}</dt>
          <dd>{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Detail({
  asset,
  assets,
  action,
  onChange,
  onDeleted,
}: {
  asset: AssetSummary;
  assets: AssetSummary[];
  action: Action;
  onChange: () => void;
  onDeleted: () => void;
}) {
  const { busy, error, run } = useAction();
  const remove = useAction();
  // Opens by itself when an edit was cut short, so the restored draft is on screen.
  const [editing, setEditing] = useState(() => readDraft(actionDraft(asset.id, action)) !== undefined);
  const cancelEdit = () => {
    clearDraft(actionDraft(asset.id, action));
    setEditing(false);
  };
  const [changedNote, setChangedNote] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [confirm, setConfirm] = useState("");
  const res = action.result;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold">{action.label}</h3>
          <p className="text-[13px] text-muted">
            Record {when(action.recordTime)}
            {action.snapshot
              ? `, snapshot at ledger ${action.snapshot.ledger} with ${action.snapshot.holderCount} holders`
              : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            busy={busy}
            onClick={() =>
              void run(async () => {
                await api(`/actions/${action.id}/reconcile`, { method: "POST" });
                onChange();
              })
            }
          >
            Reconcile again
          </Button>
          <Button
            type="button"
            onClick={() => {
              if (editing) cancelEdit();
              else setEditing(true);
              setDeleting(false);
              setChangedNote(undefined);
            }}
          >
            {editing ? "Cancel edit" : "Edit"}
          </Button>
          <Button
            variant="danger"
            type="button"
            onClick={() => {
              setDeleting((v) => !v);
              setEditing(false);
              setConfirm("");
            }}
          >
            Delete
          </Button>
        </div>
      </div>
      <ActionTerms action={action} assets={assets} />
      {error && <ErrorNote message={error} />}
      {changedNote && <Notice>{changedNote}</Notice>}
      {editing && (
        <NewAction
          key={action.id}
          asset={asset}
          assets={assets}
          initial={action}
          onCancel={cancelEdit}
          onDone={() => {
            setEditing(false);
            setChangedNote("Corporate action changed, re-snapshotted, and reconciled.");
            onChange();
          }}
        />
      )}
      {deleting && (
        <form
          className="flex max-w-md flex-col gap-3 rounded border border-line bg-surface p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void remove.run(async () => {
              await api(`/actions/${action.id}`, { method: "DELETE" });
              clearDraft(actionDraft(asset.id, action));
              setDeleting(false);
              setConfirm("");
              onDeleted();
            });
          }}
        >
          <p className="text-[13px] text-muted">
            Deleting this corporate action removes its snapshot, reconciliation results, and any sign-offs on its
            breaks. It cannot be undone.
          </p>
          <Field label={`Type "${action.label}" to confirm`}>
            <input
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className={inputClass}
              autoFocus
              required
            />
          </Field>
          {remove.error && <ErrorNote message={remove.error} />}
          <div className="flex gap-2">
            <Button variant="danger" busy={remove.busy} type="submit" disabled={confirm !== action.label}>
              Delete action
            </Button>
            <Button
              type="button"
              onClick={() => {
                setDeleting(false);
                setConfirm("");
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
      {action.state === "scheduled" && (
        <Notice>
          The indexed chain has not reached the record time yet. Concord takes the snapshot and reconciles this action
          by itself once it does.
        </Notice>
      )}
      <SnapshotSection assetCode={asset.code} action={action} />
      {res && (
        <>
          <WarningList warnings={res.warnings} />
          <Figures
            items={[
              { label: "Result", value: <StatusBadge status={action.state} /> },
              { label: `Expected (${res.flowAsset.code})`, value: <Units value={res.summary.expectedTotal} /> },
              { label: `Observed (${res.flowAsset.code})`, value: <Units value={res.summary.observedTotal} /> },
              {
                label: "Difference",
                value: <Units value={res.summary.difference} signed />,
                ...(res.summary.difference === "0" ? {} : { tone: "bad" as const }),
              },
              {
                label: "Open breaks",
                value: action.openBreaks,
                tone: action.openBreaks ? ("bad" as const) : ("ok" as const),
              },
            ]}
          />
          {res.breaks.length > 0 ? (
            <Section title="Breaks">
              <BreakTable
                key={action.id}
                assetId={asset.id}
                breaks={res.breaks}
                link={{ action: String(action.id) }}
                onChange={onChange}
              />
            </Section>
          ) : (
            <MissingBreakNotice breaks={[]} link={{ action: String(action.id) }} />
          )}
          <Section
            title="Entitlements"
            aside={<span className="text-xs text-muted">Chain read through {when(res.reconciledThrough)}</span>}
          >
            {res.lines.length === 0 && (
              <p className="text-[13px] text-muted">Nobody held units at the record time, so nothing was due.</p>
            )}
            <TableWrap>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Holder</th>
                    <th className="r">Record holding</th>
                    <th className="r">Expected</th>
                    <th className="r">Observed</th>
                    <th className="r">Difference</th>
                    <th>Result</th>
                    <th>Transactions</th>
                  </tr>
                </thead>
                <tbody>
                  {res.lines.map((l) => (
                    <tr key={l.address}>
                      <td>
                        <Addr value={l.address} />
                      </td>
                      <td className="r">
                        <Units value={l.basis} />
                      </td>
                      <td className="r">
                        <Units value={l.expected} />
                      </td>
                      <td className="r">
                        <Units value={l.observed} />
                      </td>
                      <td className="r">
                        <Units value={l.difference} signed />
                      </td>
                      <td>
                        <StatusBadge status={l.status} />
                      </td>
                      <td>
                        <span className="flex flex-wrap gap-2">
                          {l.txHashes.map((h) => (
                            <Tx key={h} hash={h} />
                          ))}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </Section>
        </>
      )}
    </div>
  );
}

export function Actions({
  asset,
  assets,
  onChange,
}: {
  asset: AssetSummary;
  assets: AssetSummary[];
  onChange: () => void;
}) {
  const list = useLoad(() => api<Action[]>(`/assets/${asset.id}/actions`), [asset.id]);
  const [query, setQuery] = useRouteQuery();
  const selected = query.get("action");
  const [creating, setCreating] = useState(() => readDraft(actionDraft(asset.id)) !== undefined);
  // An action just saved is in the address before the reloaded list has it; that is not a bad link.
  const [saved, setSaved] = useState<string>();
  // The break stays only while its action does, and one from a link to a missing action never opens here.
  const select = (id: number) => {
    const same = id === current?.id && (!selected || selected === String(id));
    setQuery({ action: String(id), ...(same ? {} : { break: undefined }) });
  };
  const refresh = (id?: number) => {
    if (id) {
      setSaved(String(id));
      select(id);
    }
    setCreating(false);
    list.reload();
    onChange();
  };
  const actions = list.data ?? [];
  const linked = actions.find((a) => String(a.id) === selected);
  const current = linked ?? actions[0];
  if (list.loading && !list.data) return <Skeleton rows={6} />;
  if (list.error) return <ErrorNote message={list.error} />;
  return (
    <div className="flex flex-col gap-8">
      <div className="flex items-center justify-between gap-3">
        <p className="max-w-[65ch] text-[13px] text-muted">
          Each action freezes holdings at its record time, works out what every holder is owed, and compares that with
          what the ledger shows afterwards.
        </p>
        <Button
          variant="primary"
          onClick={() => {
            if (creating) clearDraft(actionDraft(asset.id));
            setCreating(!creating);
          }}
        >
          {creating ? "Cancel" : "New action"}
        </Button>
      </div>
      {creating && <NewAction asset={asset} assets={assets} onDone={refresh} />}
      {actions.length === 0 && !creating && (
        <Empty title="No corporate actions yet">
          Record a dividend, split or redemption to take a record-date snapshot and reconcile its execution.
        </Empty>
      )}
      {selected && !linked && selected !== saved && (
        <Notice>
          The corporate action this link points to was not found.
          {current ? " The first one in the list is shown instead." : ""}
        </Notice>
      )}
      {actions.length > 0 && (
        <TableWrap>
          <table className="tbl">
            <thead>
              <tr>
                <th>Action</th>
                <th>Type</th>
                <th>Record time</th>
                <th>Result</th>
                <th className="r">Open breaks</th>
              </tr>
            </thead>
            <tbody>
              {actions.map((a) => (
                <tr
                  key={a.id}
                  onClick={() => select(a.id)}
                  className={`cursor-pointer ${a.id === current?.id ? "bg-sunken" : "hover:bg-sunken"}`}
                >
                  <td>
                    <button type="button" className="text-left font-medium" onClick={() => select(a.id)}>
                      {a.label}
                    </button>
                  </td>
                  <td className="capitalize">{a.type}</td>
                  <td className="whitespace-nowrap text-[13px]">{when(a.recordTime)}</td>
                  <td>
                    <StatusBadge status={a.state} />
                  </td>
                  <td className="r num">{a.openBreaks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {current && (
        <Detail
          asset={asset}
          assets={assets}
          action={current}
          onChange={() => refresh(current.id)}
          onDeleted={() => {
            setQuery({ action: undefined, break: undefined });
            refresh();
          }}
        />
      )}
    </div>
  );
}
