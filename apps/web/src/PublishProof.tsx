import { formatUnits, parseUnits } from "@concord/core";
import { ArrowSquareOut, Check, DownloadSimple, LinkSimple, PenNib } from "@phosphor-icons/react";
import { useState } from "react";
import {
  ApiError,
  api,
  download,
  type AssetSummary,
  type PreparedProof,
  type PublishedProof,
  type SubmittedProof,
} from "./api";
import { Addr, Button, ErrorNote, LinkButton, Section, TableWrap, Tx, Units, useAction } from "./ui";
import { NoWallet, WALLET_URL, signWithWallet } from "./wallet";

type Ready = Extract<PreparedProof, { status: "ready" }>;
type Refused = Extract<PreparedProof, { status: "refused" }>;

/** Both calls wait on Stellar, which can take longer than an ordinary request. */
const LEDGER_TIMEOUT_MS = 90_000;

export const proofPath = (asset: string, pack: string, tx?: string) => `#/proof/${asset}/${pack}${tx ? `?tx=${tx}` : ""}`;

function Refusal({ refused, asset }: { refused: Refused; asset: AssetSummary }) {
  const rows = refused.breaks.map((b) => ({
    ...b,
    holder: b.holderIds.join(", "),
    difference: formatUnits(parseUnits(b.registerUnits, asset.decimals) - parseUnits(b.chainUnits, asset.decimals), asset.decimals),
  }));
  const [only] = rows;
  return (
    <div role="alert" className="flex flex-col rounded border border-bad bg-surface">
      <div className="flex flex-col gap-1 bg-bad-bg px-4 py-3 text-bad">
        <p className="text-lg font-semibold tracking-tight">Stellar refused this register</p>
        <p className="text-[13px]">
          {rows.length === 1 ? "One holder does" : `${rows.length} holders do`} not match the balance on Stellar. Nothing
          was published.
        </p>
      </div>
      {rows.length === 1 && only ? (
        <div className="flex flex-col gap-3 px-4 py-4">
          <p className="flex flex-wrap items-center gap-x-2 text-[13px]">
            <span className="font-medium">{only.holder}</span>
            <Addr value={only.account} />
          </p>
          <dl className="grid grid-cols-2 gap-x-8 gap-y-4 sm:flex sm:gap-x-14 [&_.num]:text-2xl [&_.num]:font-semibold [&_.num]:tracking-tight">
            {[
              { label: "Your register says", value: <Units value={only.registerUnits} /> },
              { label: "Stellar says", value: <Units value={only.chainUnits} /> },
              { label: "Difference", value: <Units value={only.difference} signed /> },
            ].map((figure) => (
              <div key={figure.label} className="flex flex-col gap-1">
                <dt className="text-xs text-muted">{figure.label}</dt>
                <dd>{figure.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : (
        <TableWrap>
          <table className="tbl">
            <thead>
              <tr>
                <th scope="col">Holder</th>
                <th scope="col">Account</th>
                <th scope="col" className="r">Your register says</th>
                <th scope="col" className="r">Stellar says</th>
                <th scope="col" className="r">Difference</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.account}>
                  <td>{r.holder}</td>
                  <td><Addr value={r.account} /></td>
                  <td className="r"><Units value={r.registerUnits} /></td>
                  <td className="r"><Units value={r.chainUnits} /></td>
                  <td className="r"><Units value={r.difference} signed /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <p className="px-4 pb-4 text-[13px] text-muted">
        Signing a break off does not change this. Correct the register,{" "}
        <a href={`#/a/${asset.id}/reconciliation`} className="font-medium text-accent hover:underline">
          import it again
        </a>
        , then publish.
      </p>
    </div>
  );
}

function Accepted({ asset, ready, hash }: { asset: AssetSummary; ready: Ready; hash: string }) {
  const [copied, setCopied] = useState(false);
  const file = useAction();
  const path = proofPath(asset.id, ready.pack, hash);
  return (
    <div role="status" className="flex flex-col rounded border border-ok bg-surface">
      <div className="flex flex-col gap-1 bg-ok-bg px-4 py-3 text-ok">
        <p className="text-lg font-semibold tracking-tight">Stellar accepted this register</p>
        <p className="text-[13px]">
          {ready.holders === 1 ? "The holder matches" : `All ${ready.holders} holders match`} their balance on Stellar.
          Transaction <Tx hash={hash} />
        </p>
      </div>
      <div className="flex flex-col gap-3 px-4 py-4">
        <p className="max-w-[65ch] text-[13px] text-muted">
          Send your auditor both: the link, and the audit pack it proves. They need no Concord account.
        </p>
        <div className="flex flex-wrap gap-2">
          <LinkButton variant="primary" href={path} target="_blank" rel="noreferrer">
            <ArrowSquareOut size={16} />
            Open the proof
          </LinkButton>
          <Button
            onClick={() =>
              void navigator.clipboard
                ?.writeText(new URL(path, location.href).href)
                .then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1200);
                })
                .catch(() => undefined)
            }
          >
            {copied ? <Check size={16} /> : <LinkSimple size={16} />}
            {copied ? "Copied" : "Copy link"}
          </Button>
          <Button
            busy={file.busy}
            onClick={() =>
              void file.run(() =>
                download(`/assets/${asset.id}/audit-packs/${ready.packId}`, `concord-${asset.code}-audit.json`),
              )
            }
          >
            <DownloadSimple size={16} />
            Download this pack
          </Button>
        </div>
        {file.error && <ErrorNote message={file.error} />}
      </div>
    </div>
  );
}

/**
 * Publishes the newest reconciled register to Stellar. The contract there reads every balance
 * itself and refuses a register that does not match, whoever signs it.
 */
export function PublishProof({ asset }: { asset: AssetSummary }) {
  const [prepared, setPrepared] = useState<PreparedProof>();
  const [sent, setSent] = useState<SubmittedProof>();
  const [step, setStep] = useState<"signing" | "sending">();
  const [noWallet, setNoWallet] = useState(false);
  const check = useAction();
  const send = useAction();
  const again = useAction();

  const prepare = () => {
    setPrepared(undefined);
    setSent(undefined);
    setNoWallet(false);
    void check.run(async () =>
      setPrepared(await api<PreparedProof>(`/assets/${asset.id}/proofs/prepare`, { method: "POST", timeoutMs: LEDGER_TIMEOUT_MS })),
    );
  };
  const sign = (ready: Ready) => {
    setNoWallet(false);
    void send
      .run(async () => {
        setStep("signing");
        let xdr: string;
        try {
          xdr = await signWithWallet(ready.xdr, ready.passphrase, ready.signer);
        } catch (e) {
          setNoWallet(e instanceof NoWallet);
          throw e;
        }
        setStep("sending");
        setSent(await api<SubmittedProof>(`/assets/${asset.id}/proofs`, { body: { xdr }, timeoutMs: LEDGER_TIMEOUT_MS }));
      })
      .finally(() => setStep(undefined));
  };
  const lookAgain = (pending: SubmittedProof) =>
    void again.run(async () => {
      try {
        await api<PublishedProof>(`/proofs/${asset.id}/${pending.pack}`);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) throw new Error("Stellar has not recorded it yet.");
        throw e;
      }
      setSent({ ...pending, status: "accepted" });
    });

  const ready = prepared?.status === "ready" ? prepared : undefined;
  return (
    <Section title="Publish to Stellar">
      <p className="max-w-[65ch] text-[13px] text-muted">
        A contract on Stellar reads every holder's balance and compares it with your latest register. If they all match,
        it records the audit pack's digest for anyone to check. If one is wrong, it refuses, whoever signs.
      </p>
      {!ready && (
        <div>
          <Button variant="primary" busy={check.busy} onClick={prepare}>
            {check.busy ? "Stellar is checking every holder" : prepared ? "Check again" : "Publish to Stellar"}
          </Button>
        </div>
      )}
      {check.error && <ErrorNote message={check.error} />}
      {prepared?.status === "refused" && <Refusal refused={prepared} asset={asset} />}

      {ready && !sent && (
        <div className="flex flex-col gap-4 rounded border border-line bg-surface p-4">
          <div role="status" className="flex flex-col gap-1">
            <p className="font-medium">Every holder matches. Sign to publish.</p>
            <p className="max-w-[65ch] text-[13px] text-muted">
              Only the fund's admin account can publish. Concord never sees its key: your wallet signs, and shows you the
              transaction first.
            </p>
          </div>
          <dl className="grid grid-cols-[110px_1fr] gap-y-2 text-[13px]">
            <dt className="text-muted">Holders</dt>
            <dd className="num">{ready.holders}</dd>
            <dt className="text-muted">Units</dt>
            <dd><Units value={ready.units} /></dd>
            <dt className="text-muted">Signs as</dt>
            <dd><Addr value={ready.signer} /></dd>
            <dt className="text-muted">Pack digest</dt>
            <dd className="num break-all">{ready.pack}</dd>
          </dl>
          {send.error && <ErrorNote message={send.error} />}
          {noWallet && (
            <p className="text-[13px] text-muted">
              <a href={WALLET_URL} target="_blank" rel="noreferrer" className="font-medium text-accent hover:underline">
                Install Varial
              </a>{" "}
              (it was called Freighter), then reload this page.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" busy={send.busy} onClick={() => sign(ready)}>
              <PenNib size={16} />
              {step === "signing" ? "Waiting for Varial" : step === "sending" ? "Publishing" : "Sign with Varial"}
            </Button>
            <Button disabled={send.busy} onClick={() => setPrepared(undefined)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {ready && sent?.status === "accepted" && <Accepted asset={asset} ready={ready} hash={sent.hash} />}
      {ready && sent?.status === "refused" && (
        <div className="flex flex-col items-start gap-3">
          <ErrorNote message="The transaction failed on Stellar, so nothing was recorded. A balance may have moved after the check." />
          <p className="text-[13px]">
            Transaction <Tx hash={sent.hash} />
          </p>
          <Button onClick={prepare}>Check the register again</Button>
        </div>
      )}
      {ready && sent?.status === "pending" && (
        <div role="status" className="flex flex-col items-start gap-3 rounded border border-line bg-surface p-4 text-[13px]">
          <p>
            Sent, but Stellar has not settled it yet. Transaction <Tx hash={sent.hash} />
          </p>
          {again.error && <ErrorNote message={again.error} />}
          <Button busy={again.busy} onClick={() => lookAgain(sent)}>
            Look again
          </Button>
        </div>
      )}
    </Section>
  );
}
