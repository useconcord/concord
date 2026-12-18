import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Candidate, Network } from "./api";
import { Overview } from "./Overview";
import { mockApi, type MockApi } from "./test/mockApi";

/**
 * The first step of watching an asset is finding it, and nothing is watched on a guess: what is
 * typed is read as a contract id, a CODE:ISSUER pair, a plain asset code (which is looked up) or
 * as nothing valid. The form is not exported, so it is opened through Overview, as a person does.
 */

const CONTRACT = "CLQV27EJOTY5CHMRW3AFKPUZ6DINSX4BGLQV27EJOTY5CHMRW3AFKPUZ";
const ISSUER = "GDKRY7GNU3CJQX6FMT2BIPW5ELSZAHOV4DKRY7GNU3CJQX6FMT2BIPW5";
const FORMAT_ERROR =
  "Enter an asset code of up to 12 letters or digits, CODE:ISSUER, or a contract id starting with C.";

const candidate: Candidate = {
  asset: `BENJI:${ISSUER}`,
  code: "BENJI",
  issuer: ISSUER,
  contractId: CONTRACT,
  trustlines: 1200,
  authorizedUnits: "5000.0000000",
  authRequired: false,
  authRevocable: false,
  clawbackEnabled: false,
};

let mock: MockApi | undefined;

function serve(routes: Parameters<typeof mockApi>[0] = {}) {
  mock?.cleanup();
  mock = mockApi(routes);
  return mock;
}

beforeEach(() => {
  location.hash = "#/";
});

afterEach(() => {
  mock?.cleanup();
  mock = undefined;
});

/** Every URL `fetch` was called with, query strings included (the mock records only the path). */
const urls = () => (fetch as unknown as Mock).mock.calls.map(([url]) => String(url));

async function open(network: Network = "mainnet") {
  const user = userEvent.setup();
  render(<Overview assets={[]} network={network} onChange={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "Watch asset" }));
  return user;
}

async function find(user: ReturnType<typeof userEvent.setup>, text: string) {
  const box = screen.getByLabelText(/^Asset on/);
  await user.clear(box);
  if (text !== "") await user.type(box, text);
  await user.click(screen.getByRole("button", { name: "Find" }));
}

describe("WatchForm: five kinds of input", () => {
  it("takes a contract id straight to the confirm panel without asking the server", async () => {
    serve();
    const user = await open();
    await find(user, CONTRACT);

    expect(screen.getByText("Contract token")).toBeInTheDocument();
    expect(screen.getByText("on Mainnet")).toBeInTheDocument();
    expect(screen.getByText(CONTRACT)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose another" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Watch asset" })).toBeInTheDocument();
    expect(urls()).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says which network the contract is on", async () => {
    serve();
    const user = await open("testnet");
    await find(user, CONTRACT);

    expect(screen.getByText("on Testnet")).toBeInTheDocument();
    expect(screen.queryByText("on Mainnet")).toBeNull();
  });

  it("takes a CODE:ISSUER pair straight to the confirm panel, titled with the code", async () => {
    serve();
    const user = await open();
    await find(user, `USDC:${ISSUER}`);

    expect(screen.getByText("USDC")).toBeInTheDocument();
    expect(screen.getByText("on Mainnet")).toBeInTheDocument();
    expect(screen.getByText(`Issued by ${ISSUER}`)).toBeInTheDocument();
    expect(urls()).toEqual([]);
  });

  it("looks a plain code up, with exactly one request for it", async () => {
    serve({ "GET /lookup": () => [candidate] });
    const user = await open();
    await find(user, "BENJI");

    expect(
      await screen.findByText(
        "One issuer uses this code. Anyone can issue an asset under any code, so pick by the issuer address your records hold.",
      ),
    ).toBeInTheDocument();
    expect(urls()).toEqual(["/api/lookup?network=mainnet&code=BENJI"]);
    expect(mock?.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /lookup"]);
    // Looking up is not choosing: there is no confirm panel yet.
    expect(screen.queryByRole("button", { name: "Choose another" })).toBeNull();
  });

  it("refuses text that is none of those, saying what is wanted and sending nothing", async () => {
    serve();
    const user = await open();
    await find(user, "bad code!");

    expect(await screen.findByRole("alert")).toHaveTextContent(FORMAT_ERROR);
    expect(urls()).toEqual([]);
    // Still on the search step, with what was typed.
    expect(screen.getByLabelText(/^Asset on/)).toHaveValue("bad code!");
    expect(screen.queryByRole("button", { name: "Choose another" })).toBeNull();
  });

  it("refuses a lower-case contract id: contract ids are upper case", async () => {
    serve();
    const user = await open();
    await find(user, CONTRACT.toLowerCase());

    expect(await screen.findByRole("alert")).toHaveTextContent(FORMAT_ERROR);
    expect(urls()).toEqual([]);
    expect(screen.queryByText("Contract token")).toBeNull();
  });
});

describe("WatchForm: the lookup request", () => {
  it("names the network the workspace is on", async () => {
    serve({ "GET /lookup": () => [] });
    const user = await open("testnet");
    await find(user, "BENJI");

    await screen.findByText(/exists on Testnet/);
    expect(urls()).toEqual(["/api/lookup?network=testnet&code=BENJI"]);
  });

  it("trims the code before it is sent", async () => {
    serve({ "GET /lookup": () => [] });
    const user = await open();
    await find(user, "  BENJI  ");

    await screen.findByText(/exists on Mainnet/);
    expect(urls()).toEqual(["/api/lookup?network=mainnet&code=BENJI"]);
  });

  it("keeps the case of the code, letters and digits as they are", async () => {
    serve({ "GET /lookup": () => [] });
    const user = await open();
    await find(user, "UsDc2");

    await screen.findByText(/exists on Mainnet/);
    expect(urls()).toEqual(["/api/lookup?network=mainnet&code=UsDc2"]);
  });

  it("encodes the code as a query value, and anything that would need encoding never reaches it", async () => {
    // The code is run through encodeURIComponent; what a plain code may hold (letters and digits)
    // is unchanged by it, and everything else is refused before a request is built.
    serve({ "GET /lookup": () => [] });
    const user = await open();
    for (const text of ["A&B", "A/B", "A?b=1", "A=B", "BEN JI", "A%20B", "A#B", "A+B", "É", "BENJI;x"]) {
      await find(user, text);
      expect(await screen.findByRole("alert"), text).toHaveTextContent(FORMAT_ERROR);
      expect(screen.getByLabelText(/^Asset on/), text).toHaveValue(text);
      expect(urls(), text).toEqual([]);
    }
    expect(urls()).toEqual([]);
  });

  it("accepts a code of 12 and refuses one of 13", async () => {
    serve({ "GET /lookup": () => [] });
    const user = await open();
    await find(user, "ABCDEFGHIJKL");
    await screen.findByText(/exists on Mainnet/);
    expect(urls()).toEqual(["/api/lookup?network=mainnet&code=ABCDEFGHIJKL"]);

    await find(user, "ABCDEFGHIJKLM");
    expect(await screen.findByRole("alert")).toHaveTextContent(FORMAT_ERROR);
    expect(urls()).toHaveLength(1);
  });

  it("says so when the lookup fails, and shows no table", async () => {
    serve({ "GET /lookup": { handler: () => ({ error: "the ledger is busy" }), status: 503 } });
    const user = await open();
    await find(user, "BENJI");

    expect(await screen.findByRole("alert")).toHaveTextContent("the ledger is busy");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("drops an earlier answer when something else is searched for", async () => {
    serve({ "GET /lookup": () => [candidate] });
    const user = await open();
    await find(user, "BENJI");
    expect(await screen.findByRole("table")).toBeInTheDocument();

    await find(user, CONTRACT);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("Contract token")).toBeInTheDocument();

    // Going back to the search does not bring the earlier answer back.
    await user.click(screen.getByRole("button", { name: "Choose another" }));
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("WatchForm: what is a contract id, a pair and a code", () => {
  it.each([
    ["a contract id one character short", CONTRACT.slice(0, -1)],
    ["a contract id one character long", `${CONTRACT}A`],
    ["a contract id with a character outside base32 (1)", `C1${CONTRACT.slice(2)}`],
    ["a contract id with a character outside base32 (8)", `C8${CONTRACT.slice(2)}`],
    ["an account id on its own (G...)", ISSUER],
    ["a pair with a lower-case issuer", `USDC:${ISSUER.toLowerCase()}`],
    ["a pair with a short issuer", `USDC:${ISSUER.slice(0, -1)}`],
    ["a pair with a long issuer", `USDC:${ISSUER}A`],
    ["a pair with a 13-character code", `ABCDEFGHIJKLM:${ISSUER}`],
    ["a pair with no code", `:${ISSUER}`],
    ["a pair with an issuer starting with C", `USDC:${CONTRACT}`],
  ])("refuses %s, and sends nothing", async (_what, text) => {
    serve();
    const user = await open();
    await find(user, text);

    expect(await screen.findByRole("alert")).toHaveTextContent(FORMAT_ERROR);
    expect(urls()).toEqual([]);
  });

  it("takes a pair with a 12-character code and one with digits", async () => {
    serve();
    const user = await open();
    await find(user, `ABCDEFGHIJKL:${ISSUER}`);
    expect(screen.getByText("ABCDEFGHIJKL")).toBeInTheDocument();
    expect(screen.getByText(`Issued by ${ISSUER}`)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Choose another" }));
    await find(user, `T3ST1:${ISSUER}`);
    expect(screen.getByText("T3ST1")).toBeInTheDocument();
    expect(urls()).toEqual([]);
  });

  it("sends nothing when the box is empty", async () => {
    serve();
    const user = await open();
    await find(user, "");

    expect(urls()).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText(/^Asset on/)).toBeRequired();
  });

  it("clears an earlier refusal when the next search is fine", async () => {
    serve({ "GET /lookup": () => [] });
    const user = await open();
    await find(user, "bad code!");
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    await find(user, "BENJI");
    await screen.findByText(/exists on Mainnet/);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
