import { parseUnits } from "./amount.js";

/** One register line, as the register proof contract checks it. */
export interface ProofLine {
  account: string;
  /** In the asset's smallest unit. */
  units: bigint;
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

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const VERSION_ACCOUNT = 6 << 3;
const VERSION_CONTRACT = 2 << 3;

/** CRC-16/XMODEM, the checksum at the end of a Stellar address. */
function crc16(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** An address as XDR `SCAddress`: an account (`G...`) or a contract (`C...`). */
function addressXdr(address: string): Uint8Array {
  const bad = () => new Error(`not a Stellar account or contract: "${address}"`);
  if (!/^[GC][A-Z2-7]{55}$/.test(address)) throw bad();
  // 56 characters of 5 bits are exactly 35 bytes: version, 32-byte key, checksum.
  const raw = new Uint8Array(35);
  let bits = 0;
  let value = 0;
  let at = 0;
  for (const ch of address) {
    value = ((value << 5) | BASE32.indexOf(ch)) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      raw[at++] = (value >> bits) & 0xff;
    }
  }
  const version = address.startsWith("G") ? VERSION_ACCOUNT : VERSION_CONTRACT;
  if (raw[0] !== version || crc16(raw.subarray(0, 33)) !== (raw[33]! | (raw[34]! << 8))) throw bad();
  const key = raw.subarray(1, 33);
  // SC_ADDRESS_TYPE_ACCOUNT (0) then PUBLIC_KEY_TYPE_ED25519 (0), or SC_ADDRESS_TYPE_CONTRACT (1).
  const out = new Uint8Array(version === VERSION_ACCOUNT ? 40 : 36);
  out[3] = version === VERSION_ACCOUNT ? 0 : 1;
  out.set(key, out.length - 32);
  return out;
}

const compareBytes = (a: Uint8Array, b: Uint8Array): number => {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return a.length - b.length;
};

const SCV_I128 = 10;
const SCV_MAP = 17;
const SCV_ADDRESS = 18;

/**
 * The bytes behind the contract's `lines_hash`: the lines as an XDR `ScVal` map from address to
 * i128, in Stellar's key order. Their SHA-256 is what the contract records, so an audit pack can
 * be tied to the exact lines Stellar checked with nothing but this and a hash function.
 */
export function proofLinesXdr(lines: readonly ProofLine[]): Uint8Array {
  const entries = lines
    .map(({ account, units }) => ({ account, units, key: addressXdr(account) }))
    .sort((a, b) => compareBytes(a.key, b.key));
  const out = new Uint8Array(12 + entries.reduce((size, e) => size + 4 + e.key.length + 20, 0));
  const view = new DataView(out.buffer);
  view.setUint32(0, SCV_MAP);
  view.setUint32(4, 1); // the map is present
  view.setUint32(8, entries.length);
  let at = 12;
  entries.forEach(({ account, units, key }, i) => {
    if (i > 0 && compareBytes(key, entries[i - 1]!.key) === 0) {
      throw new Error(`account ${account} appears twice in the register lines`);
    }
    if (BigInt.asIntN(128, units) !== units) throw new Error(`units out of range for ${account}`);
    view.setUint32(at, SCV_ADDRESS);
    out.set(key, at + 4);
    at += 4 + key.length;
    view.setUint32(at, SCV_I128);
    view.setBigInt64(at + 4, units >> 64n);
    view.setBigUint64(at + 12, BigInt.asUintN(64, units));
    at += 20;
  });
  return out;
}
