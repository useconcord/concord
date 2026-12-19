import { Check, Copy, DownloadSimple } from "@phosphor-icons/react";
import { useState } from "react";
import { download, type AssetSummary } from "../api";
import { Badge, Button, ErrorNote, Field, LOCAL_TIME_HINT, Section, inputClass, localToIso, useAction } from "../ui";
import { verifyAuditPack, type VerifyPackResult } from "../verifyPack";

const SECTIONS = [
  ["holdings", "Holdings", "Every holder and balance at the end of the period."],
  ["breaks", "Breaks", "Every break raised in the period with its sign-off note."],
  ["controls", "Controls log", "Freezes, authorisations and clawbacks with their instructions."],
  ["events", "Ledger events", "The raw event trail the figures are derived from."],
  ["positions", "Positions", "Lines of each reconciliation run in the period."],
  ["runs", "Reconciliation runs", "Each reconciliation run in the period with its summary."],
  ["actions", "Corporate actions", "Corporate actions recorded in the period."],
  ["journal", "Transaction journal", "The loaded transaction journal entries."],
  ["instructions", "Instructions", "The loaded control instructions."],
] as const;

export function Export({ asset }: { asset: AssetSummary }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [lastDigest, setLastDigest] = useState<string>();
  const [copiedDigest, setCopiedDigest] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyFile, setVerifyFile] = useState<string>();
  const [verifyResult, setVerifyResult] = useState<VerifyPackResult>();
  const { busy, error, run } = useAction();

  const query = () => {
    const q = new URLSearchParams();
    if (from) q.set("from", localToIso(from));
    if (to) q.set("to", localToIso(to));
    return q;
  };

  const get = (extra: Record<string, string>, name: string) =>
    run(() => {
      const q = query();
      for (const [k, v] of Object.entries(extra)) q.set(k, v);
      return download(`/assets/${asset.id}/export?${q}`, name);
    });

  const downloadAuditPack = () =>
    run(async () => {
      const q = query();
      q.set("download", "1");
      const text = await download(`/assets/${asset.id}/export?${q}`, `concord-${asset.code}-audit.json`);
      let sha: string | undefined;
      if (typeof text === "string" && text.length > 0) {
        try {
          const parsed = JSON.parse(text) as Record<string, unknown>;
          if (typeof parsed.sha256 === "string") sha = parsed.sha256;
        } catch {
          // Leave digest unset if response is not JSON.
        }
      }
      setLastDigest(sha);
      setCopiedDigest(false);
    });

  async function readFileText(file: File): Promise<string> {
    if (typeof file.text === "function") return file.text();
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(reader.error ?? new Error("Could not read file"));
      reader.readAsText(file);
    });
  }

  async function onVerifyFile(file: File | undefined) {
    if (!file) return;
    setVerifyFile(file.name);
    setVerifying(true);
    try {
      const text = await readFileText(file);
      setVerifyResult(await verifyAuditPack(text));
    } catch {
      setVerifyResult({ valid: false, error: "Could not read the selected file." });
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="grid max-w-xl gap-4 md:grid-cols-2">
        <Field label="Period from" hint="Empty starts at the first indexed ledger.">
          <input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Period to" hint={`Empty ends at the latest indexed ledger. ${LOCAL_TIME_HINT}`}>
          <input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} className={inputClass} />
        </Field>
      </div>
      {error && <ErrorNote message={error} />}
      <Section title="Audit pack">
        <p className="max-w-[65ch] text-[13px] text-muted">
          One JSON file with holdings, reconciliations, corporate actions, the controls log and the event trail for the
          period. It carries a SHA-256 digest of its content so a reviewer can confirm it was not altered. The{" "}
          <a
            href="https://github.com/useconcord/concord/blob/main/docs/auditor-guide.md"
            target="_blank"
            rel="noreferrer"
            className="font-medium text-accent hover:underline"
          >
            auditor guide
          </a>{" "}
          explains each section and how to check the digest without Concord.
        </p>
        <div>
          <Button variant="primary" busy={busy} onClick={() => void downloadAuditPack()}>
            <DownloadSimple size={16} />
            Download audit pack
          </Button>
        </div>
        {lastDigest && (
          <div role="status" className="flex max-w-2xl flex-col gap-1.5 rounded border border-line bg-surface p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted">Downloaded pack SHA-256</span>
              <Button
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(lastDigest)
                    .then(() => {
                      setCopiedDigest(true);
                      setTimeout(() => setCopiedDigest(false), 1200);
                    })
                    .catch(() => undefined);
                }}
              >
                {copiedDigest ? <Check size={14} /> : <Copy size={14} />}
                {copiedDigest ? "Copied" : "Copy digest"}
              </Button>
            </div>
            <code className="num break-all text-[12px]">{lastDigest}</code>
          </div>
        )}
        <div className="flex max-w-2xl flex-col gap-3 border-t border-line pt-4">
          <Field
            label="Verify a pack"
            hint="Recomputes the pack's SHA-256 locally in your browser (works offline; nothing is uploaded). Current packs use RFC 8785 canonical JSON so key order does not matter; legacy packs hashed with raw JSON.stringify depend on original key order."
          >
            <input
              type="file"
              accept=".json,application/json"
              disabled={verifying}
              onChange={(e) => {
                void onVerifyFile(e.currentTarget.files?.[0]);
                e.currentTarget.value = "";
              }}
              className={inputClass}
            />
          </Field>
          {verifyResult && (
            <div
              role={verifyResult.valid ? "status" : "alert"}
              className="flex flex-col gap-1.5 rounded border border-line bg-surface p-3 text-[13px]"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={verifyResult.valid ? "ok" : "bad"}>
                  {verifyResult.valid ? "Digest matches" : "Digest mismatch"}
                </Badge>
                {verifyFile && <span className="font-medium">{verifyFile}</span>}
              </div>
              {verifyResult.valid ? (
                <p className="text-muted">
                  SHA-256 verified offline ({verifyResult.format} format):{" "}
                  <code className="num break-all text-text">{verifyResult.computed}</code>
                </p>
              ) : (
                <>
                  <p className="text-bad">{verifyResult.error}</p>
                  {verifyResult.expected && verifyResult.computed && (
                    <dl className="grid grid-cols-[80px_1fr] gap-y-1 text-xs">
                      <dt className="text-muted">Recorded</dt>
                      <dd className="num break-all">{verifyResult.expected}</dd>
                      <dt className="text-muted">Computed</dt>
                      <dd className="num break-all">{verifyResult.computed}</dd>
                    </dl>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </Section>
      <Section title="Spreadsheets">
        <ul className="grid gap-x-8 gap-y-4 md:grid-cols-2">
          {SECTIONS.map(([key, title, text]) => (
            <li key={key} className="flex items-start justify-between gap-4">
              <div>
                <p className="font-medium">{title}</p>
                <p className="text-[13px] text-muted">{text}</p>
              </div>
              <Button busy={busy} onClick={() => void get({ section: key }, `concord-${asset.code}-${key}.csv`)}>
                <DownloadSimple size={16} />
                CSV
              </Button>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
