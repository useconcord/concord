import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetSummary, PreparedProof } from "./api";
import { PublishProof } from "./PublishProof";
import { Export } from "./tabs/Export";
import { expectNoViolations } from "./test/axe";
import { mockApi, type MockApi } from "./test/mockApi";

const ADMIN = `G${"A".repeat(55)}`;
const OTHER = `G${"B".repeat(55)}`;
const HOLDER = `G${"C".repeat(55)}`;
const PACK = "ab".repeat(32);
const HASH = "cd".repeat(32);
const TESTNET = "Test SDF Network ; September 2015";

const wallet = vi.hoisted(() => ({
  isConnected: vi.fn(),
  requestAccess: vi.fn(),
  getNetwork: vi.fn(),
  signTransaction: vi.fn(),
}));
vi.mock("@stellar/varial-sdk", () => ({ default: wallet }));

const ASSET: AssetSummary = {
  id: "CASSET", network: "testnet", code: "FUND", name: "Alpha Fund", decimals: 7, state: "ready", startMode: "ledger",
  ignore: [], supply: "1000", holderCount: 5, eventCount: 10, incomplete: false, lastRun: null,
  openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
};
const READY: PreparedProof = {
  status: "ready", reconciliationId: 1, packId: 4, pack: PACK, holders: 5, units: "10500", contract: "CPROOF",
  passphrase: TESTNET, xdr: "UNSIGNED", signer: ADMIN,
};
const PREPARE = "POST /assets/CASSET/proofs/prepare";
const SEND = "POST /assets/CASSET/proofs";

let mock: MockApi;
const open = (routes: Parameters<typeof mockApi>[0]) => {
  mock = mockApi(routes);
  return render(<PublishProof asset={ASSET} />);
};
const click = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
const sent = () => mock.calls.filter((c) => c.path === "/assets/CASSET/proofs");

beforeEach(() => {
  wallet.isConnected.mockReset().mockResolvedValue({ isConnected: true });
  wallet.requestAccess.mockReset().mockResolvedValue({ address: ADMIN });
  wallet.getNetwork.mockReset().mockResolvedValue({ network: "TESTNET", networkPassphrase: TESTNET });
  wallet.signTransaction.mockReset().mockResolvedValue({ signedTxXdr: "SIGNED", signerAddress: ADMIN });
});
afterEach(() => mock.cleanup());

describe("publishing a register", () => {
  it("signs in the wallet, sends the signed transaction and offers the proof link", async () => {
    const { container } = open({ [PREPARE]: READY, [SEND]: { hash: HASH, status: "accepted", pack: PACK } });
    await click("Publish to Stellar");
    await screen.findByText("Every holder matches. Sign to publish.");
    expect(wallet.requestAccess).not.toHaveBeenCalled();
    await expectNoViolations(container);

    await click("Sign with Varial");
    await screen.findByText("Stellar accepted this register");
    expect(wallet.signTransaction).toHaveBeenCalledWith("UNSIGNED", { networkPassphrase: TESTNET, address: ADMIN });
    expect(sent().map((c) => c.body)).toEqual([{ xdr: "SIGNED" }]);
    expect(screen.getByRole("link", { name: "Open the proof" })).toHaveAttribute("href", `#/proof/CASSET/${PACK}?tx=${HASH}`);
    await expectNoViolations(container);
  });

  it("names the one holder Stellar disagrees about, with both figures", async () => {
    const { container } = open({
      [PREPARE]: {
        status: "refused", reconciliationId: 1,
        breaks: [{ account: HOLDER, holderIds: ["H1"], registerUnits: "5001", chainUnits: "5000" }],
      },
    });
    await click("Publish to Stellar");
    const refusal = await screen.findByRole("alert");
    expect(refusal).toHaveTextContent("Stellar refused this register");
    expect(refusal).toHaveTextContent("One holder does not match the balance on Stellar. Nothing was published.");
    expect(within(refusal).getByText("H1")).toBeInTheDocument();
    expect(within(refusal).getByText("5,001")).toBeInTheDocument();
    expect(within(refusal).getByText("5,000")).toBeInTheDocument();
    expect(within(refusal).getByText("+1")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign with Varial" })).not.toBeInTheDocument();
    await expectNoViolations(container);
  });

  it("lists several wrong holders in a table", async () => {
    const { container } = open({
      [PREPARE]: {
        status: "refused", reconciliationId: 1,
        breaks: [
          { account: HOLDER, holderIds: ["H1"], registerUnits: "2", chainUnits: "1" },
          { account: OTHER, holderIds: ["H2", "H3"], registerUnits: "1", chainUnits: "3" },
        ],
      },
    });
    await click("Publish to Stellar");
    expect(await screen.findByRole("alert")).toHaveTextContent("2 holders do not match");
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.getByRole("row", { name: /H2, H3/ })).toHaveTextContent("-2");
    await expectNoViolations(container);
  });

  it.each([
    ["the wallet is missing", () => wallet.isConnected.mockResolvedValue({ isConnected: false }), /not installed/],
    ["the wallet is on another account", () => wallet.requestAccess.mockResolvedValue({ address: OTHER }), /Switch it to the fund's admin account/],
    ["the wallet is on another network", () => wallet.getNetwork.mockResolvedValue({ network: "PUBLIC", networkPassphrase: "Public" }), /Switch it to Testnet/],
    [
      "the person says no",
      () => wallet.signTransaction.mockResolvedValue({ signedTxXdr: "", signerAddress: "", error: { code: -4, message: "The user rejected this request." } }),
      /The user rejected this request/,
    ],
  ])("sends nothing when %s, and can be tried again", async (_, arrange, message) => {
    arrange();
    open({ [PREPARE]: READY });
    await click("Publish to Stellar");
    await click("Sign with Varial");
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(sent()).toEqual([]);
    expect(await screen.findByRole("button", { name: "Sign with Varial" })).toBeEnabled();
  });

  it("does not call a transaction that failed on Stellar a success", async () => {
    open({ [PREPARE]: READY, [SEND]: { hash: HASH, status: "refused", pack: PACK } });
    await click("Publish to Stellar");
    await click("Sign with Varial");
    expect(await screen.findByRole("alert")).toHaveTextContent("nothing was recorded");
    expect(screen.queryByRole("link", { name: "Open the proof" })).not.toBeInTheDocument();
  });

  it("looks again for a transaction Stellar has not settled, without sending it twice", async () => {
    let recorded = false;
    open({
      [PREPARE]: READY,
      [SEND]: { hash: HASH, status: "pending", pack: PACK },
      [`GET /proofs/CASSET/${PACK}`]: () => {
        if (!recorded) throw new Error("not yet");
        return { pack: PACK };
      },
    });
    await click("Publish to Stellar");
    await click("Sign with Varial");
    await click("Look again");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    recorded = true;
    await click("Look again");
    await screen.findByText("Stellar accepted this register");
    expect(sent()).toHaveLength(1);
  });

  it("is offered for testnet assets only", () => {
    mock = mockApi({});
    const { rerender } = render(<Export asset={{ ...ASSET, network: "mainnet" }} />);
    expect(screen.queryByRole("button", { name: "Publish to Stellar" })).not.toBeInTheDocument();
    rerender(<Export asset={ASSET} />);
    expect(screen.getByRole("button", { name: "Publish to Stellar" })).toBeInTheDocument();
  });
});
