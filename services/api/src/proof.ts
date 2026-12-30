/**
 * The register proof contract (contracts/register-proof), as Concord uses it.
 *
 * Concord prepares a transaction and the asset's admin signs it in their own wallet: no key is
 * ever sent here. The contract, not Concord, decides whether the register matches.
 */
import {
  Account,
  Address,
  BASE_FEE,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { parseUnits } from "@concord/core";
import { ChainError } from "./chain.js";
import type { NetworkConfig } from "./config.js";

/**
 * Holders one proof may cover. A transaction reads each balance as its own ledger entry and the
 * network allows 200 of those, so this leaves a little room.
 */
export const MAX_PROOF_LINES = 190;

export interface ProofLine {
  account: string;
  /** In the asset's smallest unit. */
  units: bigint;
}

/**
 * Register lines as the contract's map argument. Stellar only accepts a map whose keys are in its
 * own order, and hashing the same bytes gives the `lines_hash` the contract records, so a pack
 * can be tied to the exact lines that were checked. An account may appear once only. */
export function encodeLines(lines: readonly ProofLine[]): xdr.ScVal {
  const entries = lines.map(({ account, units }) => {
    const address = new Address(account);
    return { account, units, address, order: Buffer.from(address.toScAddress().toXDR()) };
  });
  // By the address's raw bytes: the text form sorts differently, as base32 puts digits last.
  entries.sort((a, b) => Buffer.compare(a.order, b.order));
  entries.forEach((entry, i) => {
    if (i > 0 && entry.order.equals(entries[i - 1]!.order)) {
      throw new Error(`account ${entry.account} appears twice in the register lines`);
    }
  });
  return xdr.ScVal.scvMap(
    entries.map(
      ({ address, units }) =>
        new xdr.ScMapEntry({ key: address.toScVal(), val: nativeToScVal(units, { type: "i128" }) }),
    ),
  );
}

/** The contract's `lines_hash` for these lines, as lower-case hex. */
export function linesHash(lines: readonly ProofLine[]): string {
  return Buffer.from(hash(Buffer.from(encodeLines(lines).toXDR()))).toString("hex");
}

/** The parts of an audit pack that decide what is published. */
export interface ProofPack {
  asset: { decimals: number };
  reconciliations: Array<{ id: number; lines: Array<Record<string, unknown>> }>;
}

/**
 * The register lines an audit pack stands for: every account on the register in the pack's newest
 * reconciliation. Anyone holding the pack can derive the same lines and compare their hash.
 */
export function packLines(pack: ProofPack): ProofLine[] {
  const run = pack.reconciliations.reduce<ProofPack["reconciliations"][number] | undefined>(
    (newest, r) => (newest && newest.id > r.id ? newest : r),
    undefined,
  );
  return (run?.lines ?? [])
    .filter((l) => Array.isArray(l.holderIds) && l.holderIds.length > 0)
    .map((l) => ({ account: String(l.address), units: parseUnits(String(l.registerUnits), pack.asset.decimals) }));
}

/** A line the contract says is wrong. */
export interface ProofBreak {
  account: string;
  registerUnits: bigint;
  chainUnits: bigint;
}

/** What the contract recorded. */
export interface Proof {
  seq: number;
  asset: string;
  publisher: string;
  pack: string;
  linesHash: string;
  holders: number;
  units: bigint;
  ledger: number;
  closedAt: string;
}

export interface SubmittedProof {
  hash: string;
  /** "pending" when the network had not settled it before this gave up waiting. */
  status: "accepted" | "refused" | "pending";
}

/** What Concord needs from the contract. Replaced in tests. */
export interface ProofChain {
  readonly contract: string;
  readonly passphrase: string;
  check(asset: string, lines: readonly ProofLine[]): Promise<ProofBreak[]>;
  /** A publish transaction for the asset's admin to sign. */
  prepare(asset: string, pack: string, lines: readonly ProofLine[]): Promise<{ xdr: string; signer: string }>;
  /** The asset and pack a signed publish transaction is for; throws if it is anything else. */
  read(signedXdr: string): { asset: string; pack: string };
  submit(signedXdr: string): Promise<SubmittedProof>;
  byPack(asset: string, pack: string): Promise<Proof | undefined>;
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Reads need a source account but not one that exists. */
const NOBODY = StrKey.encodeEd25519PublicKey(Buffer.alloc(32));
const NOT_FOUND = /Error\(Contract, #6\)/;
const MISMATCH = /Error\(Contract, #1\)/;

/** Raised when balances moved between the check and preparing the transaction. */
export class RegisterMoved extends Error {}

export class StellarProofs implements ProofChain {
  private readonly servers: rpc.Server[];
  readonly passphrase: string;

  constructor(
    network: NetworkConfig,
    readonly contract: string,
    private readonly waitMs = 24_000,
  ) {
    this.passphrase = network.passphrase;
    this.servers = network.rpc.map(
      ({ url, headers }) =>
        new rpc.Server(url, { timeout: 15_000, allowHttp: url.startsWith("http:"), ...(headers ? { headers } : {}) }),
    );
  }

  /** Try each endpoint, twice over. The provider's own words stay in the log, not the reply. */
  private async ask<T>(fn: (server: rpc.Server) => Promise<T>): Promise<T> {
    let last: unknown;
    for (const server of [...this.servers, ...this.servers]) {
      try {
        return await fn(server);
      } catch (err) {
        last = err;
      }
    }
    console.error("register proof: no Stellar endpoint answered:", (last as Error)?.message);
    throw new ChainError("Stellar did not answer. Nothing was published; try again.", "unavailable");
  }

  private build(source: Account, contract: string, fn: string, args: xdr.ScVal[], fee = BASE_FEE): Transaction {
    return new TransactionBuilder(source, { fee, networkPassphrase: this.passphrase })
      .setTimeout(300)
      .addOperation(Operation.invokeContractFunction({ contract, function: fn, args }))
      .build();
  }

  /** Dry-run a read-only call. Returns the contract's error text instead of throwing it. */
  private async dryRun(contract: string, fn: string, args: xdr.ScVal[]): Promise<{ value: unknown } | { error: string }> {
    const tx = this.build(new Account(NOBODY, "0"), contract, fn, args);
    const sim = await this.ask((server) => server.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(sim)) return { error: sim.error };
    if (!sim.result) return { error: "the call returned nothing" };
    return { value: scValToNative(sim.result.retval) };
  }

  async check(asset: string, lines: readonly ProofLine[]): Promise<ProofBreak[]> {
    const got = await this.dryRun(this.contract, "check", [new Address(asset).toScVal(), encodeLines(lines)]);
    if ("error" in got) {
      console.error("register proof: check failed:", got.error);
      throw new ChainError("Stellar could not check this register.", "rejected");
    }
    return (got.value as Array<{ account: string; register_units: bigint; chain_units: bigint }>).map((b) => ({
      account: b.account,
      registerUnits: b.register_units,
      chainUnits: b.chain_units,
    }));
  }

  async prepare(asset: string, pack: string, lines: readonly ProofLine[]): Promise<{ xdr: string; signer: string }> {
    const admin = await this.dryRun(asset, "admin", []);
    if ("error" in admin) throw new ChainError("Stellar could not say who administers this asset.", "rejected");
    const signer = String(admin.value);
    if (!StrKey.isValidEd25519PublicKey(signer)) {
      throw new ChainError("This asset is administered by a contract, which cannot sign here.", "rejected");
    }
    const account = await this.ask((server) => server.getAccount(signer));
    const args = [new Address(asset).toScVal(), xdr.ScVal.scvBytes(Buffer.from(pack, "hex")), encodeLines(lines)];
    const tx = this.build(account, this.contract, "publish", args, String(Number(BASE_FEE) * 100));
    const sim = await this.ask((server) => server.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(sim)) {
      if (MISMATCH.test(sim.error)) throw new RegisterMoved("a balance changed while the proof was being prepared");
      console.error("register proof: prepare failed:", sim.error);
      throw new ChainError("Stellar could not prepare this proof.", "rejected");
    }
    return { xdr: rpc.assembleTransaction(tx, sim).build().toXDR(), signer };
  }

  read(signedXdr: string): { asset: string; pack: string } {
    const tx = TransactionBuilder.fromXDR(signedXdr, this.passphrase);
    const op = tx instanceof Transaction && tx.operations.length === 1 ? tx.operations[0] : undefined;
    const call = op?.type === "invokeHostFunction" && op.func.type === "hostFunctionTypeInvokeContract" ? op.func.invokeContract : undefined;
    if (
      !call ||
      Address.fromScAddress(call.contractAddress).toString() !== this.contract ||
      String(call.functionName) !== "publish"
    ) {
      throw new Error("not a register proof");
    }
    const [asset, pack] = call.args.map((a) => scValToNative(a) as unknown);
    return { asset: String(asset), pack: hex(pack as Uint8Array) };
  }

  async submit(signedXdr: string): Promise<SubmittedProof> {
    const tx = TransactionBuilder.fromXDR(signedXdr, this.passphrase);
    const id = hex(tx.hash());
    // Sending the same transaction again is harmless: the network answers DUPLICATE.
    const sent = await this.ask((server) => server.sendTransaction(tx));
    if (sent.status === "ERROR") {
      const code = sent.errorResult?.result.type ?? "unknown";
      console.error("register proof: transaction rejected:", code);
      throw new ChainError("Stellar rejected the signed transaction. Prepare it again and sign with the fund's admin account.", "rejected");
    }
    const until = Date.now() + this.waitMs;
    while (Date.now() < until) {
      await sleep(1500);
      const got = await this.ask((server) => server.getTransaction(id)).catch(() => undefined);
      if (got?.status === "SUCCESS") return { hash: id, status: "accepted" };
      if (got?.status === "FAILED") return { hash: id, status: "refused" };
    }
    return { hash: id, status: "pending" };
  }

  async byPack(asset: string, pack: string): Promise<Proof | undefined> {
    const args = [new Address(asset).toScVal(), xdr.ScVal.scvBytes(Buffer.from(pack, "hex"))];
    const got = await this.dryRun(this.contract, "by_pack", args);
    if ("error" in got) {
      if (NOT_FOUND.test(got.error)) return undefined;
      console.error("register proof: lookup failed:", got.error);
      throw new ChainError("Stellar could not look up this proof.", "rejected");
    }
    const p = got.value as {
      seq: number; asset: string; publisher: string; pack: Uint8Array; lines_hash: Uint8Array;
      holders: number; units: bigint; ledger: number; closed_at: bigint;
    };
    return {
      seq: p.seq,
      asset: p.asset,
      publisher: p.publisher,
      pack: hex(p.pack),
      linesHash: hex(p.lines_hash),
      holders: p.holders,
      units: p.units,
      ledger: p.ledger,
      closedAt: new Date(Number(p.closed_at) * 1000).toISOString(),
    };
  }
}
