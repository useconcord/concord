import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssetSummary } from "./api";
import { Export } from "./tabs/Export";
import { canonicalJson, sha256Hex, verifyAuditPack } from "./verifyPack";

const ASSET: AssetSummary = {
  id: "FUND",
  network: "testnet",
  code: "FUND",
  name: "Alpha Fund",
  decimals: 7,
  state: "ready",
  startMode: "baseline",
  startLedger: 1,
  baselineLedger: 1,
  syncedLedger: 100,
  syncedAt: "2026-12-17T10:00:00Z",
  ignore: [],
  supply: "1000",
  holderCount: 5,
  eventCount: 10,
  incomplete: false,
  lastRun: null,
  openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
};

async function makePack(supply = "1000.0000000") {
  const content = {
    schemaVersion: 2,
    generator: "concord/0.1.0",
    asset: { id: "FUND", code: "FUND", network: "testnet", decimals: 7 },
    period: { from: "2026-01-01T00:00:00.000Z", to: "2026-12-19T00:00:00.000Z" },
    holdings: { supply, holders: [{ address: "GAAA", units: supply }] },
    reconciliations: [],
    controls: [],
    events: [],
  };
  const digest = await sha256Hex(canonicalJson(content));
  const pack = {
    ...content,
    generatedAt: "2026-12-19T12:00:00.000Z",
    sha256: digest,
  };
  return { pack, digest, raw: JSON.stringify(pack, null, 2) };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("verifyAuditPack", () => {
  it("verifies a freshly built canonical audit pack", async () => {
    const { raw, digest } = await makePack();

    const result = await verifyAuditPack(raw);
    expect(result).toEqual({
      valid: true,
      expected: digest,
      computed: digest,
      format: "canonical",
    });
  });

  it("rejects a pack when even one digit is altered", async () => {
    const { pack, digest } = await makePack("1000.0000000");
    pack.holdings.supply = "1000.0000001";

    const result = await verifyAuditPack(JSON.stringify(pack));
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.expected).toBe(digest);
      expect(result.computed).not.toBe(digest);
    }
  });

  it("verifies re-indented and key-reordered canonical packs regardless of key order", async () => {
    const { pack, digest } = await makePack();
    const reordered = JSON.stringify(
      {
        events: pack.events,
        sha256: digest,
        generatedAt: "2026-12-20T00:00:00.000Z",
        controls: pack.controls,
        reconciliations: pack.reconciliations,
        holdings: { holders: [{ units: "1000.0000000", address: "GAAA" }], supply: "1000.0000000" },
        period: { to: pack.period.to, from: pack.period.from },
        asset: { decimals: 7, network: "testnet", code: "FUND", id: "FUND" },
        generator: pack.generator,
        schemaVersion: pack.schemaVersion,
      },
      null,
      2,
    );

    const result = await verifyAuditPack(reordered);
    expect(result).toEqual({
      valid: true,
      expected: digest,
      computed: digest,
      format: "canonical",
    });
  });

  it("verifies a legacy pack whose digest hashed raw JSON.stringify without generator", async () => {
    const legacyContent = { asset: { code: "FUND" }, holdings: { supply: "50" } };
    const digest = await sha256Hex(JSON.stringify(legacyContent));
    const raw = JSON.stringify({
      ...legacyContent,
      generator: "concord/0.0.1",
      generatedAt: "2026-01-01T00:00:00.000Z",
      sha256: digest,
    });

    const result = await verifyAuditPack(raw);
    expect(result).toEqual({
      valid: true,
      expected: digest,
      computed: digest,
      format: "legacy",
    });
  });

  it("reports clear errors for invalid JSON or missing sha256", async () => {
    expect((await verifyAuditPack("{bad")).valid).toBe(false);
    expect((await verifyAuditPack(JSON.stringify({ asset: {} }))).valid).toBe(false);
  });
});

describe("Export tab digest display and offline pack verifier", () => {
  it("displays the digest after download and verifies uploaded packs offline", async () => {
    const { raw, digest } = await makePack("1000.0000000");

    const fetchMock = vi.fn(
      async () =>
        new Response(raw, {
          status: 200,
          headers: {
            "content-type": "application/json",
            "content-disposition": 'attachment; filename="concord-FUND-2026-01-01.json"',
          },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:audit-pack");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);

    render(<Export asset={ASSET} />);

    fireEvent.click(screen.getByRole("button", { name: /Download audit pack/ }));
    await waitFor(() => {
      expect(screen.getByText(digest)).toBeTruthy();
    });
    expect(createUrl).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/assets/FUND/export?download=1",
      expect.objectContaining({ credentials: "same-origin" }),
    );

    // Verify a valid file offline (no additional fetch calls)
    const fileInput = screen.getByLabelText(/Verify a pack/);
    const validFile = new File([raw], "pack-valid.json", { type: "application/json" });
    fireEvent.change(fileInput, { target: { files: [validFile] } });
    await waitFor(() => {
      expect(screen.getByText("Digest matches")).toBeTruthy();
    });

    // Verify a tampered file offline (one edited digit)
    const tampered = raw.replace("1000.0000000", "1000.0000001");
    const badFile = new File([tampered], "pack-tampered.json", { type: "application/json" });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    await waitFor(() => {
      expect(screen.getByText("Digest mismatch")).toBeTruthy();
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
