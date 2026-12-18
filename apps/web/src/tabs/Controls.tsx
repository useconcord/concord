import { useRef, useState } from "react";
import { api, type AssetSummary, type Controls as ControlsData, type ImportedInstruction, type Issue } from "../api";
import { BreakTable } from "../breaks";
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
  Section,
  Skeleton,
  TableWrap,
  TemplateLink,
  Tx,
  Units,
  inputClass,
  formatFileSize,
  readFile,
  useAction,
  useLoad,
  when,
} from "../ui";

const TYPES: Record<string, string> = {
  authorize: "Authorise",
  freeze: "Freeze",
  unfreeze: "Unfreeze",
  clawback: "Clawback",
};

const INSTRUCTIONS_PAGE_SIZE = 25;

function ImportedInstructions({
  assetId,
  version,
  onDeleted,
}: {
  assetId: string;
  version: number;
  onDeleted: () => void;
}) {
  const list = useLoad(() => api<ImportedInstruction[]>(`/assets/${assetId}/instructions`), [assetId, version]);
  const [page, setPage] = useState(0);
  const [confirming, setConfirming] = useState<string>();
  const remove = useAction();

  if (list.loading && !list.data) return <Skeleton rows={3} />;
  if (list.error) return <ErrorNote message={list.error} />;

  const items = list.data ?? [];
  if (items.length === 0) {
    return (
      <Section title="Imported instructions">
        <Empty title="No instructions imported yet">
          <div className="flex flex-col items-start gap-2">
            <span>Import an instructions CSV above to match on-chain control actions against approvals.</span>
            <TemplateLink kind="instructions" />
          </div>
        </Empty>
      </Section>
    );
  }

  const pageCount = Math.max(1, Math.ceil(items.length / INSTRUCTIONS_PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const slice = items.slice(safePage * INSTRUCTIONS_PAGE_SIZE, (safePage + 1) * INSTRUCTIONS_PAGE_SIZE);

  return (
    <Section
      title="Imported instructions"
      aside={
        <span className="text-xs text-muted">
          {items.length} {items.length === 1 ? "instruction" : "instructions"}
        </span>
      }
    >
      {remove.error && <ErrorNote message={remove.error} />}
      <TableWrap>
        <table className="tbl">
          <thead>
            <tr>
              <th>Ref</th>
              <th>Type</th>
              <th>Account</th>
              <th>Issued</th>
              <th>Approver</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {slice.map((inst) => (
              <tr key={inst.ref}>
                <td className="num font-medium">{inst.ref}</td>
                <td>{TYPES[inst.type] ?? inst.type}</td>
                <td>
                  <Addr value={inst.account} />
                </td>
                <td className="whitespace-nowrap text-[13px] text-muted">{when(inst.issuedAt)}</td>
                <td className="text-[13px]">{inst.approvedBy || <span className="text-muted">—</span>}</td>
                <td>
                  <Badge tone={inst.matched ? "ok" : "warn"}>{inst.matched ? "Matched" : "Unmatched"}</Badge>
                </td>
                <td className="r whitespace-nowrap">
                  {confirming === inst.ref ? (
                    <span className="inline-flex items-center gap-2">
                      <Button
                        variant="danger"
                        busy={remove.busy}
                        onClick={() =>
                          void remove.run(async () => {
                            await api(`/assets/${assetId}/instructions/${encodeURIComponent(inst.ref)}`, {
                              method: "DELETE",
                            });
                            setConfirming(undefined);
                            onDeleted();
                          })
                        }
                      >
                        Confirm delete
                      </Button>
                      <Button type="button" onClick={() => setConfirming(undefined)}>
                        Keep
                      </Button>
                    </span>
                  ) : (
                    <Button type="button" onClick={() => setConfirming(inst.ref)}>
                      Delete
                    </Button>
                  )}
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
    </Section>
  );
}

export function Controls({ asset, onChange }: { asset: AssetSummary; onChange: () => void }) {
  const { data, error, loading, reload } = useLoad(
    () => api<ControlsData>(`/assets/${asset.id}/controls`),
    [asset.id, asset.syncedLedger],
  );
  const file = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<{ name: string; size: number }>();
  const [previewCsv, setPreviewCsv] = useState<string>();
  const upload = useAction();
  const [note, setNote] = useState<string>();
  const [issues, setIssues] = useState<Issue[]>([]);
  const [version, setVersion] = useState(0);
  const refresh = () => {
    setVersion((v) => v + 1);
    reload();
    onChange();
  };
  if (loading && !data) return <Skeleton rows={8} />;
  if (!data) {
    return (
      <div className="flex flex-col items-start gap-3">
        <ErrorNote message={error ?? "The controls log could not be loaded."} />
        <Button onClick={reload}>Try again</Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-8">
      {error && <ErrorNote message={`Showing the last log loaded. ${error}`} />}
      <Figures
        items={[
          { label: "Control actions on chain", value: data.summary.controls },
          { label: "Backed by an instruction", value: data.summary.instructed },
          {
            label: "No instruction",
            value: data.summary.uninstructed,
            ...(data.summary.uninstructed ? { tone: "bad" as const } : {}),
          },
          {
            label: "Instructions never executed",
            value: data.summary.unexecuted,
            ...(data.summary.unexecuted ? { tone: "bad" as const } : {}),
          },
          { label: "Awaiting execution", value: data.summary.pending },
        ]}
      />

      {data.breaks.length > 0 && (
        <Section title="Exceptions">
          <BreakTable assetId={asset.id} breaks={data.breaks} onChange={refresh} />
        </Section>
      )}

      <Section title="Log" aside={<span className="text-xs text-muted">Chain read through {when(data.asOf)}</span>}>
        {data.records.length === 0 ? (
          <Empty title="No control actions seen">
            Authorisations, freezes and clawbacks appear here as the issuer uses them on chain.
          </Empty>
        ) : (
          <TableWrap>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Closed</th>
                  <th>Action</th>
                  <th>Account</th>
                  <th className="r">Units</th>
                  <th>Instruction</th>
                  <th>Approved by</th>
                  <th>Reason</th>
                  <th>Transaction</th>
                </tr>
              </thead>
              <tbody>
                {data.records.map((r) => (
                  <tr key={r.eventId}>
                    <td className="whitespace-nowrap text-[13px]">{when(r.closedAt)}</td>
                    <td className="font-medium">{TYPES[r.type] ?? r.type}</td>
                    <td>
                      <Addr value={r.account} />
                    </td>
                    <td className="r">{r.units !== null && <Units value={r.units} />}</td>
                    <td>
                      {r.instruction ? (
                        <span className="num">{r.instruction.ref}</span>
                      ) : (
                        <Badge tone="bad">None</Badge>
                      )}
                    </td>
                    <td className="text-[13px]">{r.instruction?.approvedBy}</td>
                    <td className="max-w-[28ch] text-[13px]">{r.instruction?.reason}</td>
                    <td>
                      <Tx hash={r.txHash} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Section>

      {data.pending.length > 0 && (
        <Section title="Awaiting execution">
          <TableWrap>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Instruction</th>
                  <th>Action</th>
                  <th>Account</th>
                  <th>Approved</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {data.pending.map((i) => (
                  <tr key={i.ref}>
                    <td className="num">{i.ref}</td>
                    <td>{TYPES[i.type] ?? i.type}</td>
                    <td>
                      <Addr value={i.account} />
                    </td>
                    <td className="whitespace-nowrap text-[13px]">{when(i.issuedAt)}</td>
                    <td className="text-[13px]">{i.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Section>
      )}

      <Section title="Instructions">
        <form
          className="flex max-w-xl flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void upload.run(async () => {
              const csv = await readFile(file.current?.files?.[0]);
              const out = await api<{ instructions: number; issues: Issue[] }>(`/assets/${asset.id}/instructions`, {
                body: { csv },
              });
              setIssues(out.issues);
              setNote(`${out.instructions} ${out.instructions === 1 ? "instruction" : "instructions"} loaded.`);
              refresh();
            });
          }}
        >
          <Field
            label="Instruction file"
            hint="CSV with ref, type (authorize, freeze, unfreeze or clawback), account and issued_at. Optional: units (required for a clawback), approved_by, reason. An instruction covers an action taken within 72 hours after it."
          >
            <input
              ref={file}
              type="file"
              accept=".csv,text/csv"
              className={`${inputClass} py-1`}
              onChange={(e) => {
                const f = e.target.files?.[0];
                setChosen(f ? { name: f.name, size: f.size } : undefined);
                setPreviewCsv(undefined);
                if (f)
                  void readFile(f)
                    .then(setPreviewCsv)
                    .catch(() => setPreviewCsv(undefined));
              }}
            />
            {chosen && (
              <span className="text-xs text-muted">
                {chosen.name} ({formatFileSize(chosen.size)})
              </span>
            )}
          </Field>
          {previewCsv && <CsvPreview kind="instructions" csv={previewCsv} decimals={asset.decimals} />}
          <TemplateLink kind="instructions" />
          {upload.error && <ErrorNote message={upload.error} />}
          {note && (
            <p role="status" className="text-[13px] text-muted">
              {note}
            </p>
          )}
          <IssueList issues={issues} what="instruction file" />
          <div>
            <Button busy={upload.busy} type="submit">
              Import instructions
            </Button>
          </div>
        </form>
      </Section>
      <ImportedInstructions assetId={asset.id} version={version} onDeleted={refresh} />
    </div>
  );
}
