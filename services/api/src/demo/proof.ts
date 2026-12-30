/**
 * The register proof contract, end to end on Stellar testnet.
 *
 * Creates a practice fund with invented holders, deploys the contract (or uses the one in
 * CONCORD_PROOF_CONTRACT), publishes a register that matches the chain, then sends the same
 * register with one unit added to one holder and shows Stellar refusing it.
 *
 *   stellar contract build --manifest-path contracts/register-proof/Cargo.toml
 *   pnpm demo:proof <path to register_proof.wasm>
 *
 * Every account is made fresh and is worthless. The issuer's key is kept in the data directory,
 * which git ignores, so the same fund can publish again.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  Address,
  Asset,
  AuthClawbackEnabledFlag,
  AuthRequiredFlag,
  AuthRevocableFlag,
  BASE_FEE,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  hash,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { loadConfig } from "../config.js";
import { encodeLines, linesHash, type ProofLine } from "../proof.js";

const config = loadConfig();
const testnet = config.networks.testnet;
const server = new rpc.Server(testnet.rpc[0]!.url);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const explorer = (kind: "tx" | "contract", id: string) => `https://stellar.expert/explorer/testnet/${kind}/${id}`;

async function retry<T>(what: string, fn: () => Promise<T>, attempts = 6): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      // A simulation that ran and failed will fail again; only the network is worth retrying.
      if (i >= attempts || /simulation/i.test((err as Error).message)) {
        throw new Error(`${what}: ${(err as Error).message}`);
      }
      await sleep(1500 * i);
    }
  }
}

type Outcome = rpc.Api.GetSuccessfulTransactionResponse | rpc.Api.GetFailedTransactionResponse;
type Tx = ReturnType<TransactionBuilder["build"]>;

async function builder(source: Keypair, fee: number): Promise<TransactionBuilder> {
  const account = await retry("getAccount", () => server.getAccount(source.publicKey()));
  return new TransactionBuilder(account, { fee: String(fee), networkPassphrase: testnet.passphrase }).setTimeout(300);
}

/** Send a signed transaction and wait for its result, whether it succeeds or fails. */
async function settle(label: string, tx: Tx): Promise<Outcome & { hash: string }> {
  const id = Buffer.from(tx.hash()).toString("hex");
  const sent = await retry("sendTransaction", () => server.sendTransaction(tx));
  if (sent.status === "ERROR") throw new Error(`${label} rejected: ${JSON.stringify(sent.errorResult ?? sent)}`);
  for (let i = 0; i < 90; i++) {
    await sleep(2000);
    const got = await server.getTransaction(id).catch(() => undefined);
    if (!got || got.status === "NOT_FOUND") continue;
    console.log(`  ${label.padEnd(38)} ${got.status.padEnd(8)} ledger ${got.ledger}`);
    return { ...got, hash: id } as Outcome & { hash: string };
  }
  throw new Error(`${label} did not settle (${id})`);
}

async function must(label: string, tx: Tx): Promise<rpc.Api.GetSuccessfulTransactionResponse & { hash: string }> {
  const got = await settle(label, tx);
  if (got.status !== "SUCCESS") throw new Error(`${label} failed on-chain (${got.hash})`);
  return got as rpc.Api.GetSuccessfulTransactionResponse & { hash: string };
}

async function call(label: string, source: Keypair, op: xdr.Operation) {
  const tx = (await builder(source, Number(BASE_FEE) * 100)).addOperation(op).build();
  const ready = await retry(label, () => server.prepareTransaction(tx));
  ready.sign(source);
  return { ready, result: await must(label, ready as Tx) };
}

/** An authorisation carried by the transaction's own signature. */
function signedBySource(contract: string, fn: string, args: xdr.ScVal[]): xdr.SorobanAuthorizationEntry {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: fn, args }),
      ),
      subInvocations: [],
    }),
  });
}

async function main(): Promise<void> {
  const wasmPath = process.argv[2];
  const existing = process.env.CONCORD_PROOF_CONTRACT;
  if (!wasmPath && !existing) throw new Error("pass the path to register_proof.wasm, or set CONCORD_PROOF_CONTRACT");

  const issuer = Keypair.random();
  const fund = new Asset("ACMEF", issuer.publicKey());
  const assetId = fund.contractId(testnet.passphrase);
  const holders = [5000n, 3400n, 1500n, 400n, 200n].map((shares) => ({
    key: Keypair.random(),
    shares,
    units: shares * 10_000_000n,
  }));

  console.log("Creating a practice fund on testnet:");
  await retry("friendbot", async () => {
    const res = await fetch(`https://friendbot.stellar.org/?addr=${issuer.publicKey()}`, {
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok && res.status !== 400) throw new Error(`HTTP ${res.status}`);
  });
  const setup = await builder(issuer, Number(BASE_FEE) * 100);
  setup.addOperation(
    Operation.setOptions({ setFlags: (AuthRequiredFlag | AuthRevocableFlag | AuthClawbackEnabledFlag) as 11 }),
  );
  for (const { key, shares } of holders) {
    const account = key.publicKey();
    setup
      .addOperation(Operation.createAccount({ destination: account, startingBalance: "10" }))
      .addOperation(Operation.changeTrust({ asset: fund, source: account }))
      .addOperation(Operation.setTrustLineFlags({ trustor: account, asset: fund, flags: { authorized: true } }))
      .addOperation(Operation.payment({ destination: account, asset: fund, amount: String(shares) }));
  }
  const setupTx = setup.build();
  setupTx.sign(issuer, ...holders.map((h) => h.key));
  await must("fund, holders and shares", setupTx);
  await call("asset contract", issuer, Operation.createStellarAssetContract({ asset: fund }));

  let contract = existing;
  let deployTx: string | undefined;
  if (!contract) {
    const wasm = readFileSync(wasmPath!);
    await call("upload register proof", issuer, Operation.uploadContractWasm({ wasm }));
    const { result } = await call(
      "deploy register proof",
      issuer,
      Operation.createCustomContract({
        address: new Address(issuer.publicKey()),
        wasmHash: Buffer.from(hash(wasm)),
        constructorArgs: [],
      }),
    );
    contract = String(scValToNative(result.returnValue!));
    if (!StrKey.isValidContract(contract)) throw new Error(`unexpected contract id ${contract}`);
    deployTx = result.hash;
  }

  // Kept before publishing, so a failure below still leaves the fund usable.
  const dir = join(config.dataDir, "demo");
  mkdirSync(dir, { recursive: true });
  const lines: ProofLine[] = holders.map((h) => ({ account: h.key.publicKey(), units: h.units }));
  writeFileSync(
    join(dir, "proof-fund.json"),
    JSON.stringify(
      { network: "testnet", contract, assetId, code: fund.getCode(), issuer: issuer.publicKey(), issuerSecret: issuer.secret(),
        lines: lines.map((l) => ({ account: l.account, units: String(l.units) })) },
      null,
      2,
    ) + "\n",
    { mode: 0o600 },
  );

  // Stands in for an audit pack's digest: this run has no Concord workspace behind it.
  const standIn = Buffer.from(hash(Buffer.from(`concord register proof demo ${assetId}`)));
  const args = (register: ProofLine[]) => [
    new Address(assetId).toScVal(),
    xdr.ScVal.scvBytes(standIn),
    encodeLines(register),
  ];

  console.log("\nPublishing:");
  const good = await call(
    "register that matches",
    issuer,
    Operation.invokeContractFunction({ contract, function: "publish", args: args(lines) }),
  );
  const proof = scValToNative(good.result.returnValue!) as { seq: number; lines_hash: Uint8Array; units: bigint };
  if (Buffer.from(proof.lines_hash).toString("hex") !== linesHash(lines)) {
    throw new Error("the recorded lines hash differs from the one computed here");
  }

  // A wallet would stop here, because the dry run already fails. Send it anyway, with the
  // accepted transaction's resources, so the refusal itself is on the public ledger.
  const wrong = lines.map((l, i) => (i === 0 ? { ...l, units: l.units + 10_000_000n } : l));
  const wrongArgs = args(wrong);
  const envelope = good.ready.toEnvelope();
  if (envelope.type !== "envelopeTypeTx" || envelope.v1.tx.ext.type !== "sorobanData") {
    throw new Error("the accepted transaction carries no resources to reuse");
  }
  const data = envelope.v1.tx.ext.sorobanData;
  const refusedTx = (await builder(issuer, Number(good.ready.fee)))
    .addOperation(
      Operation.invokeContractFunction({
        contract,
        function: "publish",
        args: wrongArgs,
        auth: [signedBySource(contract, "publish", wrongArgs)],
      }),
    )
    .setSorobanData(data)
    .build();
  refusedTx.sign(issuer);
  const refused = await settle("same register, one share added", refusedTx);
  if (refused.status !== "FAILED") throw new Error(`a wrong register was accepted (${refused.hash})`);

  console.log(`
Contract   ${contract}
           ${explorer("contract", contract)}${deployTx ? `\nDeployed   ${explorer("tx", deployTx)}` : ""}
Asset      ${fund.getCode()}:${fund.getIssuer()}
           ${assetId}
Accepted   ${explorer("tx", good.result.hash)}
Refused    ${explorer("tx", refused.hash)}`);
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
