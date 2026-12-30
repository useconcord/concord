import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublishedProof } from "./api";
import { ProofPage, openPack } from "./ProofPage";
import { expectNoViolations } from "./test/axe";
import { mockApi, type MockApi } from "./test/mockApi";
import { canonicalJson, sha256Hex } from "./verifyPack";

vi.mock("./session", () => ({ useSession: () => ({ config: {} }) }));

const ASSET = `C${"A".repeat(55)}`;
const HOLDER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const HASH = "cd".repeat(32);

async function packText(units = "5000", over: Record<string, unknown> = {}): Promise<string> {
  const content = {
    asset: { id: ASSET, name: "Alpha Fund", decimals: 7 },
    reconciliations: [{ id: 1, lines: [{ address: HOLDER, holderIds: ["H1"], registerUnits: units }] }],
    ...over,
  };
  return JSON.stringify({ ...content, generatedAt: "2026-12-30T00:00:00.000Z", sha256: await sha256Hex(canonicalJson(content)) });
}
async function proofOf(text: string): Promise<PublishedProof> {
  const p = await openPack("pack.json", text);
  return {
    network: "testnet", contract: `C${"B".repeat(55)}`, seq: 2, asset: ASSET, publisher: HOLDER, pack: p.recorded,
    linesHash: p.linesHash, holders: p.holders, units: p.units.toString(), ledger: 6527798, closedAt: "2026-12-30T20:30:52.000Z",
  };
}

let mock: MockApi;
afterEach(() => mock.cleanup());
const drop = (text: string, name = "pack.json") =>
  fireEvent.change(screen.getByLabelText(/Drop the file here/), { target: { files: [new File([text], name, { type: "application/json" })] } });
const heading = (name: string) => screen.findByRole("heading", { level: 1, name });

describe("the public proof page", () => {
  it("shows a linked proof, then confirms the auditor's file is the same pack", async () => {
    const text = await packText();
    const proof = await proofOf(text);
    mock = mockApi({ [`GET /proofs/${ASSET}/${proof.pack}`]: proof });
    const { container } = render(<ProofPage asset={ASSET} pack={proof.pack} tx={HASH} />);
    await heading("Stellar accepted this register");
    expect(screen.getByLabelText("Command to look the proof up")).toHaveTextContent(`by_pack --asset ${ASSET}`);
    expect(container.querySelector(`a[href*="/tx/${HASH}"]`)).not.toBeNull();

    drop(text);
    await heading("This is the pack Stellar accepted");
    expect(screen.getAllByText("Same")).toHaveLength(4);
    // The file is never sent: only the proof was asked for.
    expect(mock.calls.map((c) => [c.method, c.body])).toEqual([["GET", undefined]]);
    await expectNoViolations(container);
  });

  it("finds the proof from the file alone", async () => {
    const text = await packText();
    const proof = await proofOf(text);
    mock = mockApi({ [`GET /proofs/${ASSET}/${proof.pack}`]: proof });
    const { container } = render(<ProofPage />);
    await heading("Check an audit pack against Stellar");
    await expectNoViolations(container);
    drop(text);
    await heading("This is the pack Stellar accepted");
  });

  it("catches a file edited after it was made, even by one share", async () => {
    const text = await packText();
    const proof = await proofOf(text);
    mock = mockApi({ [`GET /proofs/${ASSET}/${proof.pack}`]: proof });
    const { container } = render(<ProofPage asset={ASSET} pack={proof.pack} />);
    await heading("Stellar accepted this register");
    drop(text.replace('"5000"', '"5001"'));
    await heading("This is not the pack Stellar accepted");
    expect(screen.getByText(/changed after Concord made it/)).toBeInTheDocument();
    const result = (what: string) => within(screen.getByRole("rowheader", { name: what }).closest("tr")!);
    expect(result("Holders").getByText("Same")).toBeInTheDocument();
    for (const what of ["Total units", "Register lines", "Whole pack"]) expect(result(what).getByText("Different")).toBeInTheDocument();
    await expectNoViolations(container);
  });

  it("does not pass an edited file whose digest was recomputed", async () => {
    const text = await packText();
    const proof = await proofOf(text);
    mock = mockApi({ [`GET /proofs/${ASSET}/${proof.pack}`]: proof });
    render(<ProofPage asset={ASSET} pack={proof.pack} />);
    await heading("Stellar accepted this register");
    drop(await packText("5001"));
    await heading("This is not the pack Stellar accepted");
    expect(screen.getByText(/The file is a different pack/)).toBeInTheDocument();
  });

  it("says so when nothing was published, and when the lookup itself failed", async () => {
    const pack = "0".repeat(64);
    mock = mockApi({ [`GET /proofs/${ASSET}/${pack}`]: { handler: () => ({ error: "none" }), status: 404 } });
    const { unmount } = render(<ProofPage asset={ASSET} pack={pack} />);
    await heading("Stellar has no proof for this pack");
    unmount();
    mock.cleanup();
    mock = mockApi({ [`GET /proofs/${ASSET}/${pack}`]: { handler: () => ({ error: "Stellar did not answer." }), status: 502 } });
    render(<ProofPage asset={ASSET} pack={pack} />);
    await heading("This proof could not be looked up");
    expect(screen.getByRole("alert")).toHaveTextContent("Stellar did not answer.");
  });

  it.each([
    ["is not JSON", async () => "holder_id,units", /not valid JSON/],
    ["is some other JSON", async () => "{}", /missing a valid/],
    ["has an unreadable account", () => packText("1", { reconciliations: [{ id: 1, lines: [{ address: "H1", holderIds: ["H1"], registerUnits: "1" }] }] }), /cannot be read/],
  ])("explains a file that %s", async (_, text, message) => {
    mock = mockApi({});
    render(<ProofPage />);
    drop(await text());
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(mock.calls).toEqual([]);
  });
});
