import { formatUnits, packLines, proofLinesXdr, type ProofPack } from "@concord/core";
import { FileArrowDown } from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";
import { ApiError, api, type PublishedProof } from "./api";
import { useSession } from "./session";
import { buildDocumentTitle, useDocumentTitle } from "./title";
import {
  Addr,
  Badge,
  DEFAULT_EXPLORER_URL,
  ErrorNote,
  ExplorerContext,
  NetworkContext,
  Skeleton,
  Tx,
  Units,
  buildExplorerUrl,
  readText,
  when,
} from "./ui";
import { sha256Bytes, verifyAuditPack } from "./verifyPack";

/** What this browser worked out from the auditor's own file. */
export interface OpenedPack {
  name: string;
  assetId: string;
  assetName: string;
  decimals: number;
  /** The digest the file claims, and the one its content really has. */
  recorded: string;
  computed: string;
  holders: number;
  units: bigint;
  linesHash: string;
}

/** Reads a pack in the browser. Nothing is uploaded: only the asset and digest are looked up. */
export async function openPack(name: string, text: string): Promise<OpenedPack> {
  const digest = await verifyAuditPack(text);
  if (!digest.expected || !digest.computed) {
    throw new Error(digest.valid ? "This file has no digest." : digest.error);
  }
  const pack = JSON.parse(text) as ProofPack & { asset: { id?: unknown; name?: unknown; decimals: number } };
  if (typeof pack.asset?.id !== "string" || !Array.isArray(pack.reconciliations)) {
    throw new Error("This file is not a Concord audit pack.");
  }
  let lines: ReturnType<typeof packLines>;
  let linesHash: string;
  try {
    lines = packLines(pack);
    linesHash = await sha256Bytes(proofLinesXdr(lines));
  } catch {
    throw new Error("The register lines in this pack cannot be read, so Stellar cannot have checked them.");
  }
  return {
    name,
    assetId: pack.asset.id,
    assetName: typeof pack.asset.name === "string" ? pack.asset.name : pack.asset.id,
    decimals: pack.asset.decimals,
    recorded: digest.expected,
    computed: digest.computed,
    holders: lines.length,
    units: lines.reduce((sum, l) => sum + l.units, 0n),
    linesHash,
  };
}

function PackDrop({ label, onOpen, onError }: { label: string; onOpen: (pack: OpenedPack) => void; onError: (message?: string) => void }) {
  const [over, setOver] = useState(false);
  const take = async (file: File | undefined) => {
    if (!file) return;
    onError(undefined);
    try {
      onOpen(await openPack(file.name, await readText(file)));
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <label
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void take(e.dataTransfer.files[0]);
      }}
      className={`flex cursor-pointer items-center gap-4 rounded border border-dashed px-5 py-6 transition-colors duration-150 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent hover:bg-sunken ${over ? "border-accent bg-sunken" : "border-line-strong bg-surface"}`}
    >
      <FileArrowDown size={28} className="shrink-0 text-muted" />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium">{label}</span>
        <span className="text-[13px] text-muted">Drop the file here or choose it. It stays in your browser.</span>
      </span>
      <input
        type="file"
        accept=".json,application/json"
        className="sr-only"
        onChange={(e) => {
          void take(e.currentTarget.files?.[0]);
          e.currentTarget.value = "";
        }}
      />
    </label>
  );
}

function Verdict({ tone, title, children }: { tone: "ok" | "bad" | "neutral"; title: string; children: ReactNode }) {
  const look = { ok: "bg-ok-bg text-ok", bad: "bg-bad-bg text-bad", neutral: "bg-sunken text-text" }[tone];
  return (
    <div className={`flex flex-col gap-1.5 rounded px-5 py-5 ${look}`}>
      <h1 className="text-2xl font-semibold tracking-tight [text-wrap:balance]">{title}</h1>
      <p className="max-w-[60ch] text-sm [text-wrap:pretty]">{children}</p>
    </div>
  );
}

function Compare({ pack, proof }: { pack: OpenedPack; proof: PublishedProof }) {
  const units = (value: bigint) => <Units value={formatUnits(value, pack.decimals)} />;
  const rows: Array<{ what: string; file: ReactNode; chain: ReactNode; same: boolean }> = [
    { what: "Holders", file: pack.holders, chain: proof.holders, same: pack.holders === proof.holders },
    { what: "Total units", file: units(pack.units), chain: units(BigInt(proof.units)), same: pack.units === BigInt(proof.units) },
    { what: "Register lines", file: pack.linesHash, chain: proof.linesHash, same: pack.linesHash === proof.linesHash },
    { what: "Whole pack", file: pack.computed, chain: proof.pack, same: pack.computed === proof.pack },
  ];
  return (
    <div className="overflow-x-auto rounded border border-line bg-surface">
      <table className="tbl">
        <thead>
          <tr>
            <th scope="col">Compared</th>
            <th scope="col">Result</th>
            <th scope="col">Your file</th>
            <th scope="col">Recorded on Stellar</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.what} className="border-t border-line first:border-t-0">
              <th scope="row" className="!border-b-0 !text-[13px] !text-text align-top">{r.what}</th>
              <td><Badge tone={r.same ? "ok" : "bad"}>{r.same ? "Same" : "Different"}</Badge></td>
              <td className="num min-w-40 break-all">{r.file}</td>
              <td className="num min-w-40 break-all">{r.chain}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Works without Concord: the contract answers anyone who asks. Nothing is signed or sent. */
const command = ({ contract, publisher, asset, pack }: PublishedProof) =>
  [
    "stellar contract invoke --network testnet --send=no \\",
    `  --id ${contract} \\`,
    `  --source-account ${publisher} \\`,
    `  -- by_pack --asset ${asset} \\`,
    `  --pack ${pack}`,
  ].join("\n");

/**
 * The public page behind a proof link. An auditor needs no account: it shows what the contract
 * recorded and compares it with the audit pack they were sent, in their own browser.
 */
export function ProofPage({ asset, pack, tx }: { asset?: string | undefined; pack?: string | undefined; tx?: string | undefined }) {
  const { config } = useSession();
  const explorer = config.explorerUrl || DEFAULT_EXPLORER_URL;
  const [opened, setOpened] = useState<OpenedPack>();
  const [fileError, setFileError] = useState<string>();
  const [proof, setProof] = useState<PublishedProof | null>();
  const [error, setError] = useState<string>();
  useDocumentTitle(buildDocumentTitle({ page: "Register proof" }));

  // A link names the proof. Without one, the file does.
  const assetId = asset ?? opened?.assetId;
  const digest = pack ?? opened?.recorded;
  useEffect(() => {
    if (!assetId || !digest) return;
    let live = true;
    setProof(undefined);
    setError(undefined);
    api<PublishedProof>(`/proofs/${encodeURIComponent(assetId)}/${encodeURIComponent(digest)}`, { timeoutMs: 60_000 })
      .then((p) => live && setProof(p))
      .catch((e: Error) => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 404) setProof(null);
        else setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [assetId, digest]);

  const same =
    !!opened && !!proof &&
    opened.assetId === proof.asset && opened.computed === proof.pack && opened.linesHash === proof.linesHash &&
    opened.holders === proof.holders && opened.units === BigInt(proof.units);
  const txHash = tx && /^[0-9a-f]{64}$/.test(tx) ? tx : undefined;
  const contractUrl = proof && buildExplorerUrl(explorer, "testnet", "contract", proof.contract);
  const checked = proof && `${proof.holders === 1 ? "one holder's balance" : `${proof.holders} holders' balances`} at ledger ${proof.ledger.toLocaleString("en-US")}, ${when(proof.closedAt)}`;

  return (
    <ExplorerContext.Provider value={explorer}>
      <NetworkContext.Provider value="testnet">
        <div className="mx-auto flex min-h-[100dvh] max-w-[860px] flex-col gap-8 px-4 py-8 md:py-14">
          <header className="flex items-center justify-between gap-3">
            <a href="#/" className="text-base font-semibold tracking-tight">
              Concord
            </a>
            <Badge tone="warn">Testnet</Badge>
          </header>
          <main id="main" className="flex flex-col gap-8">
            <div aria-live="polite" className="flex flex-col gap-4">
              {!digest && (
                <Verdict tone="neutral" title="Check an audit pack against Stellar">
                  Open the pack a fund sent you. This page looks up what Stellar recorded and compares the two.
                </Verdict>
              )}
              {digest && proof === undefined && !error && (
                <>
                  <h1 className="text-2xl font-semibold tracking-tight">Asking Stellar</h1>
                  <Skeleton rows={3} />
                </>
              )}
              {error && (
                <>
                  <h1 className="text-2xl font-semibold tracking-tight">This proof could not be looked up</h1>
                  <ErrorNote message={error} />
                </>
              )}
              {proof === null && !error && (
                <Verdict tone="bad" title="Stellar has no proof for this pack">
                  Either it was never published, or the {pack ? "link" : "file"} was changed. Ask the fund for the proof
                  link.
                </Verdict>
              )}
              {proof && !opened && (
                <Verdict tone="ok" title="Stellar accepted this register">
                  The contract read {checked}, and every one matched the register.
                </Verdict>
              )}
              {proof && opened && same && (
                <Verdict tone="ok" title="This is the pack Stellar accepted">
                  {opened.assetName}: the contract read {checked}. Your file has the same register, line for line.
                </Verdict>
              )}
              {proof && opened && !same && (
                <Verdict tone="bad" title="This is not the pack Stellar accepted">
                  {opened.computed !== opened.recorded
                    ? "The file was changed after Concord made it. "
                    : "The file is a different pack. "}
                  Do not rely on it.
                </Verdict>
              )}
              {proof && opened && <Compare pack={opened} proof={proof} />}
            </div>

            <div className="flex flex-col gap-3">
              <PackDrop
                label={opened ? "Check another pack" : proof ? "Check that the pack you were sent is this one" : "Open an audit pack"}
                onOpen={setOpened}
                onError={setFileError}
              />
              {opened && <p className="text-[13px] text-muted">Showing {opened.name}</p>}
              {fileError && <ErrorNote message={fileError} />}
            </div>

            {proof && (
              <>
                <section className="flex flex-col gap-3">
                  <h2 className="text-[15px] font-semibold">Don't take our word for it</h2>
                  <p className="max-w-[65ch] text-[13px] text-muted">
                    The record is on Stellar, not here. {txHash ? "Open the transaction, or ask" : "Ask"} the contract
                    yourself with the Stellar CLI:
                  </p>
                  <pre tabIndex={0} aria-label="Command to look the proof up" className="num overflow-x-auto rounded bg-sunken p-3 text-[12px]">
                    {command(proof)}
                  </pre>
                  <dl className="grid grid-cols-[110px_1fr] gap-y-2 text-[13px]">
                    {txHash && (
                      <>
                        <dt className="text-muted">Transaction</dt>
                        <dd><Tx hash={txHash} /></dd>
                      </>
                    )}
                    <dt className="text-muted">Contract</dt>
                    <dd>
                      {contractUrl ? (
                        <a href={contractUrl} target="_blank" rel="noreferrer" className="num break-all text-accent hover:underline">
                          {proof.contract}
                        </a>
                      ) : (
                        <span className="num break-all">{proof.contract}</span>
                      )}
                    </dd>
                    <dt className="text-muted">Asset</dt>
                    <dd><Addr value={proof.asset} /></dd>
                    <dt className="text-muted">Signed by</dt>
                    <dd><Addr value={proof.publisher} /></dd>
                  </dl>
                </section>
                <section className="flex max-w-[65ch] flex-col gap-2 border-t border-line pt-6 text-[13px] text-muted">
                  <h2 className="text-[15px] font-semibold text-text">What this does not show</h2>
                  <p>
                    The contract checks the accounts it is given. It cannot tell if a holder was left off the register:
                    Concord checks that before publishing, but the contract does not. The proof speaks for one moment;
                    balances can move afterwards.
                  </p>
                </section>
              </>
            )}
          </main>
        </div>
      </NetworkContext.Provider>
    </ExplorerContext.Provider>
  );
}
