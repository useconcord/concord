/**
 * Offline audit-pack SHA-256 verification using Web Crypto (`crypto.subtle`).
 *
 * Current Concord packs hash RFC 8785 canonical JSON (object keys sorted by UTF-16 code units,
 * no whitespace) with `sha256`, `generatedAt`, `keyId`, and `signature` excluded — matching
 * `auditPackDigest` in `services/api/src/concord.ts`. Because keys are sorted canonically,
 * re-indenting or reordering object keys does not change the digest.
 *
 * Key-order caveat: older pre-canonical packs hashed `JSON.stringify(content)` directly with
 * `generatedAt`, `generator`, and `sha256` excluded, which depends on the original JSON key order.
 * `verifyAuditPack` checks the canonical digest first and falls back to that legacy format only
 * when the canonical digest does not match, so both current and legacy packs verify accurately
 * while any altered value always reports a mismatch.
 */

export type VerifyPackResult =
  | {
      valid: true;
      expected: string;
      computed: string;
      format: "canonical" | "legacy";
    }
  | {
      valid: false;
      expected?: string;
      computed?: string;
      error: string;
    };

/**
 * Serializes a value into RFC 8785 canonical JSON (mirrors `services/api/src/concord.ts`).
 */
export function canonicalJson(value: unknown): string {
  if (value && typeof (value as { toJSON?: unknown }).toJSON === "function") {
    value = (value as { toJSON: () => unknown }).toJSON();
  }
  if (value === null || typeof value !== "object") {
    if (typeof value === "number") {
      if (!Number.isFinite(value)) return "null";
      if (Object.is(value, -0)) return "0";
      return JSON.stringify(value);
    }
    if (typeof value === "undefined" || typeof value === "function" || typeof value === "symbol") {
      return undefined as unknown as string;
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const items = value.map((v) => {
      const s = canonicalJson(v);
      return s === undefined ? "null" : s;
    });
    return `[${items.join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const entries: string[] = [];
  for (const k of keys) {
    const val = obj[k];
    if (val === undefined || typeof val === "function" || typeof val === "symbol") continue;
    const json = canonicalJson(val);
    if (json !== undefined) {
      entries.push(`${JSON.stringify(k)}:${json}`);
    }
  }
  return `{${entries.join(",")}}`;
}

export const sha256Hex = (text: string): Promise<string> => sha256Bytes(new TextEncoder().encode(text));

export async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function verifyAuditPack(rawJson: string): Promise<VerifyPackResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { valid: false, error: "File is not valid JSON." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { valid: false, error: "Audit pack must be a JSON object." };
  }

  const record = parsed as Record<string, unknown>;
  const expected = record.sha256;
  if (typeof expected !== "string" || !/^[0-9a-f]{64}$/i.test(expected)) {
    return { valid: false, error: "Audit pack is missing a valid 64-character hex sha256 field." };
  }
  const normalizedExpected = expected.toLowerCase();

  // Current format: RFC 8785 canonical JSON excluding sha256, generatedAt, keyId, signature.
  const {
    sha256: _sha256,
    generatedAt: _generatedAt,
    keyId: _keyId,
    signature: _signature,
    ...canonicalContent
  } = record;
  const canonicalComputed = await sha256Hex(canonicalJson(canonicalContent));
  if (canonicalComputed === normalizedExpected) {
    return { valid: true, expected: normalizedExpected, computed: canonicalComputed, format: "canonical" };
  }

  // Legacy format: JSON.stringify(content) excluding generatedAt, generator, sha256 (key-order dependent).
  const { generator: _generator, ...legacyContent } = canonicalContent;
  const legacyComputed = await sha256Hex(JSON.stringify(legacyContent));
  if (legacyComputed === normalizedExpected) {
    return { valid: true, expected: normalizedExpected, computed: legacyComputed, format: "legacy" };
  }

  return {
    valid: false,
    expected: normalizedExpected,
    computed: canonicalComputed,
    error: "Digest mismatch: the pack content does not match its recorded sha256.",
  };
}
