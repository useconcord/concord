import { Asset, Keypair, Operation, TransactionBuilder, Account } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { packLines, type ProofLine } from "@concord/core";
import { StellarProofs, linesHash, RegisterMoved, type Proof, type ProofBreak, type ProofChain } from "../src/proof.js";
import { loadConfig } from "../src/config.js";
import { Client, FakeChain, ORIGIN, PASSPHRASE, at, harness, key, u } from "./helpers.js";

const CONTRACT = loadConfig({}).proofContract;

/** The contract's rules over balances a test can change. */
class FakeProofs implements ProofChain {
  readonly contract = CONTRACT;
  readonly passphrase = PASSPHRASE;
  balances = new Map<string, bigint>();
  prepared: Array<{ asset: string; pack: string; lines: readonly ProofLine[] }> = [];
  recorded = new Map<string, Proof>();
  moveBeforePrepare: (() => void) | undefined;

  async check(_asset: string, lines: readonly ProofLine[]): Promise<ProofBreak[]> {
    return lines
      .map((l) => ({ account: l.account, registerUnits: l.units, chainUnits: this.balances.get(l.account) ?? 0n }))
      .filter((b) => b.registerUnits !== b.chainUnits);
  }
  async prepare(asset: string, pack: string, lines: readonly ProofLine[]) {
    this.moveBeforePrepare?.();
    if ((await this.check(asset, lines)).length > 0) throw new RegisterMoved("moved");
    this.prepared.push({ asset, pack, lines });
    return { xdr: `unsigned:${asset}:${pack}`, signer: "GADMIN" };
  }
  read(signedXdr: string) {
    const [kind, asset, pack] = signedXdr.split(":");
    if (kind !== "signed") throw new Error("not a register proof");
    return { asset: asset!, pack: pack! };
  }
  async submit(signedXdr: string) {
    const { asset, pack } = this.read(signedXdr);
    const { lines } = this.prepared.find((p) => p.pack === pack)!;
    this.recorded.set(pack, {
      seq: 1, asset, publisher: "GADMIN", pack, linesHash: linesHash(lines), holders: lines.length,
      units: lines.reduce((sum, l) => sum + l.units, 0n), ledger: 9, closedAt: at(9),
    });
    return { hash: "ab".repeat(32), status: "accepted" as const };
  }
  async byPack(_asset: string, pack: string) {
    return this.recorded.get(pack);
  }
}

/** A signed-in workspace watching a fund with two holders on chain: 100 and 50 units. */
async function fund() {
  const proofs = new FakeProofs();
  const chain = new FakeChain();
  const h = harness({ proofs }, { testnet: { passphrase: PASSPHRASE, chain, proofs } });
  const client = new Client(h.app);
  await client.signUp("ta@example.org", "Test TA");
  const issuer = key();
  const id = new Asset("FUND", issuer).contractId(PASSPHRASE);
  const [a, b] = [key(), key()];
  for (const [to, amount] of [[a, 100], [b, 50]] as const) {
    chain.push(id, "mint", 5, { to, amount: u(amount) });
    proofs.balances.set(to, u(amount));
  }
  const watched = await client.call("/api/assets", { body: { asset: `FUND:${issuer}`, network: "testnet", fromLedger: 1, baseline: false } });
  expect(watched.status, await watched.clone().text()).toBeLessThan(300);
  await h.tenants.syncAll();
  // Importing a register reconciles it.
  const reconcile = async (rows: Array<[string, string, string]>, asOf = at(50)) => {
    const csv = ["holder_id,account,units", ...rows.map((r) => r.join(","))].join("\n");
    const imported = await client.call(`/api/assets/${id}/registers`, { body: { csv, asOf } });
    expect(imported.status, await imported.clone().text()).toBe(201);
  };
  await reconcile([["H1", a, "100"], ["H2", b, "50"]]);
  const prepare = () => client.call(`/api/assets/${id}/proofs/prepare`, { method: "POST" });
  const packs = async () => (await (await client.call(`/api/assets/${id}/audit-packs`)).json()) as Array<{ id: number; sha256: string }>;
  return { ...h, chain, proofs, client, id, a, b, reconcile, prepare, packs };
}

describe("publishing a register proof", () => {
  it("prepares, sends and shows a proof tied to the archived audit pack", async () => {
    const f = await fund();
    const res = await f.prepare();
    expect(res.status, await res.clone().text()).toBe(200);
    const ready = (await res.json()) as Record<string, unknown>;
    expect(ready).toMatchObject({ status: "ready", holders: 2, units: "150", signer: "GADMIN", contract: CONTRACT });

    const [archived] = await f.packs();
    expect(archived).toMatchObject({ id: ready.packId, sha256: ready.pack });
    const pack = await (await f.client.call(`/api/assets/${f.id}/audit-packs/${archived!.id}`)).json();

    const sent = await f.client.call(`/api/assets/${f.id}/proofs`, { body: { xdr: `signed:${f.id}:${ready.pack}` } });
    expect(await sent.json()).toMatchObject({ status: "accepted", pack: ready.pack });

    // An auditor with no account finds the proof, and derives the same lines hash from the pack.
    const seen = await f.app.request(`${ORIGIN}/api/proofs/${f.id}/${ready.pack}`);
    expect(seen.status).toBe(200);
    expect(await seen.json()).toMatchObject({
      network: "testnet",
      holders: 2,
      units: u(150).toString(),
      linesHash: linesHash(packLines(pack as Parameters<typeof packLines>[0])),
    });
  });

  it("publishes a register dated after the last ledger Concord has read", async () => {
    const f = await fund();
    await f.reconcile([["H1", f.a, "60"], ["H2", f.a, "40"], ["H3", f.b, "50"]], at(150));
    const ready = (await (await f.prepare()).json()) as { status: string; reconciliationId: number; packId: number };
    expect(ready.status).toBe("ready");
    const pack = (await (await f.client.call(`/api/assets/${f.id}/audit-packs/${ready.packId}`)).json()) as {
      reconciliations: Array<{ id: number; asOf: string }>;
    };
    expect(pack.reconciliations.find((r) => r.id === ready.reconciliationId)?.asOf).toBe(at(150));
  });

  it("names the holder Stellar disagrees about, and archives nothing", async () => {
    const f = await fund();
    await f.reconcile([["H1", f.a, "101"], ["H2", f.b, "50"]]);
    const res = await f.prepare();
    expect(await res.json()).toMatchObject({
      status: "refused",
      breaks: [{ account: f.a, holderIds: ["H1"], registerUnits: "101", chainUnits: "100" }],
    });
    expect(await f.packs()).toEqual([]);
    expect(f.proofs.prepared).toEqual([]);
  });

  it("refuses when a balance moves after the reconciliation or while preparing", async () => {
    const f = await fund();
    f.proofs.moveBeforePrepare = () => f.proofs.balances.set(f.b, u(49));
    for (let i = 0; i < 2; i++) {
      expect(await (await f.prepare()).json()).toMatchObject({
        status: "refused",
        breaks: [{ account: f.b, registerUnits: "50", chainUnits: "49" }],
      });
    }
    expect(await f.packs()).toEqual([]);
  });

  it("refuses what the contract could not see: a holder left off the register", async () => {
    const f = await fund();
    await f.reconcile([["H1", f.a, "100"]]);
    const res = await f.prepare();
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/1 on-chain holder is not on the register/);
  });

  it("refuses units with no Stellar account", async () => {
    const f = await fund();
    await f.reconcile([["H1", f.a, "100"], ["H2", f.b, "50"], ["H3", "", "5"]]);
    const res = await f.prepare();
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/no Stellar account/);
  });

  it("sends only proofs this workspace prepared for this asset", async () => {
    const f = await fund();
    const send = async (xdr: unknown) => (await f.client.call(`/api/assets/${f.id}/proofs`, { body: { xdr } })).status;
    expect(await send(undefined)).toBe(400);
    expect(await send("a payment")).toBe(400);
    expect(await send(`signed:${f.id}:${"0".repeat(64)}`)).toBe(400);
    const { pack } = (await (await f.prepare()).json()) as { pack: string };
    expect(await send(`signed:${new Asset("OTHER", key()).contractId(PASSPHRASE)}:${pack}`)).toBe(400);
    expect(f.proofs.recorded.size).toBe(0);
  });

  it("answers the public lookup without a session, and only for well-formed requests", async () => {
    const f = await fund();
    const get = async (path: string) => (await f.app.request(`${ORIGIN}/api/proofs/${path}`)).status;
    expect(await get(`${f.id}/${"0".repeat(64)}`)).toBe(404);
    expect(await get(`${f.id}/nope`)).toBe(400);
    expect(await get(`FUND/${"0".repeat(64)}`)).toBe(400);
    expect((await f.app.request(`${ORIGIN}/api/assets/${f.id}/proofs/prepare`, { method: "POST", headers: { origin: ORIGIN } })).status).toBe(401);
  });
});

describe("reading a signed transaction", () => {
  const config = loadConfig({});
  const proofs = new StellarProofs(config.networks.testnet, CONTRACT);
  const kp = Keypair.random();
  const signed = (op: Parameters<TransactionBuilder["addOperation"]>[0]) => {
    const tx = new TransactionBuilder(new Account(kp.publicKey(), "1"), { fee: "100", networkPassphrase: PASSPHRASE })
      .addOperation(op).setTimeout(60).build();
    tx.sign(kp);
    return tx.toXDR();
  };

  it("accepts nothing but a call to publish on the proof contract", () => {
    const other = new Asset("OTHER", key()).contractId(PASSPHRASE);
    expect(() => proofs.read(signed(Operation.bumpSequence({ bumpTo: "5" })))).toThrow(/not a register proof/);
    expect(() => proofs.read(signed(Operation.invokeContractFunction({ contract: other, function: "publish", args: [] })))).toThrow(/not a register proof/);
    expect(() => proofs.read(signed(Operation.invokeContractFunction({ contract: CONTRACT, function: "count", args: [] })))).toThrow(/not a register proof/);
    expect(() => proofs.read("junk")).toThrow();
  });
});
