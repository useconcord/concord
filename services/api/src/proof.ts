/**
 * Encoding for the register proof contract (contracts/register-proof).
 *
 * The contract takes a register as a map of account to units. Stellar only accepts a map whose
 * keys are in its own order, and hashing the same bytes here gives the `lines_hash` the contract
 * records, so a pack can be tied to the exact lines that were checked.
 */
import { Address, hash, nativeToScVal, xdr } from "@stellar/stellar-sdk";

export interface ProofLine {
  account: string;
  /** In the asset's smallest unit. */
  units: bigint;
}

/** Register lines as the contract's map argument. An account may appear once only. */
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
