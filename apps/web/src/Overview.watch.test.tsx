import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Network } from "./api";
import { Overview } from "./Overview";
import { mockApi, type MockApi, type MockCall } from "./test/mockApi";

const CONTRACT = "CLQV27EJOTY5CHMRW3AFKPUZ6DINSX4BGLQV27EJOTY5CHMRW3AFKPUZ";
const ISSUER = "GDKRY7GNU3CJQX6FMT2BIPW5ELSZAHOV4DKRY7GNU3CJQX6FMT2BIPW5";
const CLASSIC = `BENJI:${ISSUER}`;
const NO_DECIMALS = "this token does not state its decimals; give them when watching it";

/** Every mock that has been in place during a test, so a retry that swaps the server still counts. */
let mocks: MockApi[] = [];
const calls = (): MockCall[] => mocks.flatMap((m) => m.calls);
const posts = () => calls().filter((c) => c.method === "POST" && c.path === "/assets");

function serve(routes: Parameters<typeof mockApi>[0]) {
  mocks.at(-1)?.cleanup();
  const mock = mockApi(routes);
  mocks.push(mock);
  return mock;
}

const created = { id: "ast_42" };
const refuse = (error: string, status = 400) => ({ "POST /assets": { handler: () => ({ error }), status } });

let onChange: Mock<() => void>;

beforeEach(() => {
  mocks = [];
  onChange = vi.fn<() => void>();
  location.hash = "#/";
});

afterEach(() => {
  mocks.at(-1)?.cleanup();
  vi.unstubAllGlobals();
});

function renderOverview(network: Network = "mainnet") {
  return render(<Overview assets={[]} network={network} onChange={onChange} />);
}

/** Opens the form and picks a token by typing what is in `asset` and pressing Find. */
async function pick(asset: string, network: Network = "mainnet") {
  const user = userEvent.setup();
  renderOverview(network);
  await user.click(screen.getByRole("button", { name: "Watch asset" }));
  await user.type(screen.getByLabelText(/^Asset on/), asset);
  await user.click(screen.getByRole("button", { name: "Find" }));
  return user;
}

/** The URLs `fetch` was called with, query strings included (the mock records only the path). */
const urls = () => (fetch as unknown as Mock).mock.calls.map(([url]) => String(url));

const submit = () => screen.getByRole("button", { name: /^(Watch asset|Checking the ledger)$/ });
const decimalsField = () => screen.queryByLabelText(/^Decimals/);

describe("WatchForm: a contract that does not state its decimals", () => {
  it("asks for the decimals after the server says so, then sends them as a number", async () => {
    serve(refuse(NO_DECIMALS));
    const user = await pick(CONTRACT);

    // Picking a contract id needs no lookup, and nothing is asked for yet.
    expect(calls()).toHaveLength(0);
    expect(screen.getByText("Contract token")).toBeInTheDocument();
    expect(decimalsField()).toBeNull();

    await user.click(submit());
    expect(await screen.findByRole("alert")).toHaveTextContent(NO_DECIMALS);
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.body).toEqual({ network: "mainnet", asset: CONTRACT, ignore: [] });
    expect(posts()[0]?.body).not.toHaveProperty("decimals");

    // The field is there now, with the reason still showing above the button.
    const field = decimalsField() as HTMLInputElement;
    expect(field).toBeInTheDocument();
    expect(field).toBeRequired();
    expect(field).toHaveAttribute("inputmode", "numeric");
    expect(field).toHaveAttribute("pattern", "[0-9]{1,2}");
    expect(
      screen.getByText("This contract does not state how many decimal places its amounts carry."),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(NO_DECIMALS);

    serve({ "POST /assets": created });
    await user.type(field, "6");
    await user.click(submit());

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(posts()).toHaveLength(2);
    const second = posts()[1]?.body as Record<string, unknown>;
    expect(second).toEqual({ network: "mainnet", asset: CONTRACT, ignore: [], decimals: 6 });
    expect(typeof second.decimals).toBe("number");
    expect(location.hash).toBe("#/a/ast_42/reconciliation");
  });

  it("sends the name and the ignore list with the decimals", async () => {
    serve(refuse(NO_DECIMALS));
    const user = await pick(CONTRACT);
    await user.type(screen.getByLabelText(/^Display name/), "  Fund A  ");
    await user.type(screen.getByLabelText(/^Addresses kept off the register/), `${ISSUER}, GBBB  GCCC,,  ,GDDD `);
    await user.click(submit());
    await screen.findByRole("alert");

    serve({ "POST /assets": created });
    await user.type(decimalsField() as HTMLElement, "7");
    await user.click(submit());
    await waitFor(() => expect(onChange).toHaveBeenCalled());

    expect(posts()[1]?.body).toEqual({
      network: "mainnet",
      asset: CONTRACT,
      ignore: [ISSUER, "GBBB", "GCCC", "GDDD"],
      name: "Fund A",
      decimals: 7,
    });
  });

  it("sends 0 as the number 0 and does not drop it", async () => {
    serve(refuse(NO_DECIMALS));
    const user = await pick(CONTRACT);
    await user.click(submit());
    await screen.findByRole("alert");

    serve({ "POST /assets": created });
    await user.type(decimalsField() as HTMLElement, "0");
    await user.click(submit());
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(posts()[1]?.body).toMatchObject({ decimals: 0 });
  });

  it("holds the request back until the decimals are one or two digits", async () => {
    serve(refuse(NO_DECIMALS));
    const user = await pick(CONTRACT);
    await user.click(submit());
    await screen.findByRole("alert");
    expect(posts()).toHaveLength(1);

    const field = decimalsField() as HTMLInputElement;
    for (const bad of ["", "abc", "-1", "1.5", "123", "6a"]) {
      await user.clear(field);
      if (bad) await user.type(field, bad);
      await user.click(submit());
      expect(posts(), JSON.stringify(bad)).toHaveLength(1);
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps asking, with the server's reason, when the decimals are refused", async () => {
    serve(refuse(NO_DECIMALS));
    const user = await pick(CONTRACT);
    await user.click(submit());
    await screen.findByRole("alert");

    serve(refuse("decimals must be 0 to 18"));
    await user.type(decimalsField() as HTMLElement, "19");
    await user.click(submit());

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("decimals must be 0 to 18"));
    expect(decimalsField()).toHaveValue("19");
    expect(posts()).toHaveLength(2);
    expect(onChange).not.toHaveBeenCalled();
    expect(location.hash).toBe("#/");
  });
});

describe("WatchForm: other outcomes", () => {
  it("does not ask for decimals when the failure is about something else", async () => {
    serve(refuse("that asset is not on this network"));
    const user = await pick(CONTRACT);
    await user.click(submit());

    expect(await screen.findByRole("alert")).toHaveTextContent("that asset is not on this network");
    expect(decimalsField()).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(submit()).toBeEnabled();
  });

  it("sends no decimals when the server did not ask, and goes to the new asset", async () => {
    serve({ "POST /assets": created });
    const user = await pick(CONTRACT);
    await user.click(submit());

    await waitFor(() => expect(location.hash).toBe("#/a/ast_42/reconciliation"));
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.body).toEqual({ network: "mainnet", asset: CONTRACT, ignore: [] });
    expect(onChange).toHaveBeenCalledTimes(1);
    // The form has closed again.
    expect(screen.queryByLabelText(/^Display name/)).toBeNull();
    expect(screen.getByRole("button", { name: "Watch asset" })).toBeInTheDocument();
  });

  it("leaves the name out when it is only spaces", async () => {
    serve({ "POST /assets": created });
    const user = await pick(CONTRACT);
    await user.type(screen.getByLabelText(/^Display name/), "   ");
    await user.click(submit());
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(posts()[0]?.body).not.toHaveProperty("name");
  });

  it("says Checking the ledger, and cannot be sent twice, while the request is out", async () => {
    let release: (value: unknown) => void = () => undefined;
    serve({ "POST /assets": () => new Promise((resolve) => (release = resolve)) });
    const user = await pick(CONTRACT);
    await user.click(submit());

    await waitFor(() => expect(submit()).toBeDisabled());
    expect(submit()).toHaveTextContent("Checking the ledger");
    expect(location.hash).toBe("#/");
    release(created);
    await waitFor(() => expect(location.hash).toBe("#/a/ast_42/reconciliation"));
    expect(posts()).toHaveLength(1);
  });

  it("handles the submit itself, so the page does not reload", async () => {
    serve({ "POST /assets": created });
    await pick(CONTRACT);
    const form = submit().closest("form") as HTMLFormElement;
    // `fireEvent` returns false when the handler called preventDefault.
    expect(fireEvent.submit(form)).toBe(false);
    await waitFor(() => expect(onChange).toHaveBeenCalled());
  });

  it("goes back to the search with Choose another", async () => {
    serve({});
    const user = await pick(CONTRACT);
    await user.click(screen.getByRole("button", { name: "Choose another" }));
    expect(screen.getByLabelText(/^Asset on/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Display name/)).toBeNull();
  });
});

describe("WatchForm: choosing the asset first", () => {
  it("takes a CODE:ISSUER as it is and says who issued it, with the classic opening-balance wording", async () => {
    serve({ "POST /assets": created });
    const user = await pick(CLASSIC);
    expect(calls()).toHaveLength(0);
    expect(screen.getByText("BENJI")).toBeInTheDocument();
    expect(screen.getByText(`Issued by ${ISSUER}`)).toBeInTheDocument();
    expect(screen.getByText(/takes every holder's opening balance from Horizon/)).toBeInTheDocument();

    await user.click(submit());
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(posts()[0]?.body).toEqual({ network: "mainnet", asset: CLASSIC, ignore: [] });
  });

  it("warns that a contract may only count recent movements", async () => {
    serve({});
    await pick(CONTRACT);
    expect(screen.getByText(/If this contract belongs to a classic asset/)).toBeInTheDocument();
  });

  it("looks a bare code up on the chosen network and lets the person pick the issuer", async () => {
    serve({
      "GET /lookup": [
        {
          asset: CLASSIC,
          code: "BENJI",
          issuer: ISSUER,
          trustlines: 1234,
          authorizedUnits: "5000.0000000",
          authRequired: true,
          authRevocable: false,
          clawbackEnabled: true,
        },
      ],
      "POST /assets": created,
    });
    const user = await pick("BENJI", "testnet");

    await waitFor(() => expect(screen.getByText("One issuer uses this code.", { exact: false })).toBeInTheDocument());
    expect(calls()[0]?.path).toBe("/lookup");
    expect(screen.getByText("1,234")).toBeInTheDocument();
    expect(screen.getByText("Approval required")).toBeInTheDocument();
    expect(screen.getByText("Clawback")).toBeInTheDocument();

    await user.click(within(screen.getByRole("table")).getByRole("button", { name: "Choose" }));
    expect(screen.getByText("on Testnet")).toBeInTheDocument();
    await user.click(submit());
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(posts()[0]?.body).toEqual({ network: "testnet", asset: CLASSIC, ignore: [] });
  });

  it("asks about the typed code, spaces removed, on the network being shown", async () => {
    serve({ "GET /lookup": [] });
    await pick("  BENJI  ", "testnet");
    await waitFor(() => expect(urls()).toEqual(["/api/lookup?network=testnet&code=BENJI"]));
    expect(
      await screen.findByText(/No asset with the code BENJI exists on Testnet\. Codes are case-sensitive\./),
    ).toBeInTheDocument();
  });

  it("looks up a code that merely starts with C, instead of taking it for a contract", async () => {
    serve({ "GET /lookup": [] });
    await pick("CAT");
    await waitFor(() => expect(urls()).toEqual(["/api/lookup?network=mainnet&code=CAT"]));
    expect(screen.queryByLabelText(/^Display name/)).toBeNull();
  });

  it.each([
    ["a contract id one character short", CONTRACT.slice(0, -1)],
    ["a contract id one character long", `${CONTRACT}A`],
    ["a contract id with a character outside A-Z and 2-7", `${CONTRACT.slice(0, 20)}1${CONTRACT.slice(21)}`],
    ["a classic asset with a short issuer", "BENJI:GABC"],
    ["a classic asset whose issuer is one character short", `BENJI:${ISSUER.slice(0, -1)}`],
    ["a classic asset whose issuer is one character long", `BENJI:${ISSUER}A`],
    ["a classic asset whose issuer is a contract", `BENJI:${CONTRACT}`],
    ["a code of 13 characters", "ABCDEFGHIJKLM"],
  ])("does not take %s for an asset", async (_what, typed) => {
    serve({});
    await pick(typed);
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter an asset code of up to 12 letters or digits");
    expect(calls()).toHaveLength(0);
    expect(screen.queryByLabelText(/^Display name/)).toBeNull();
  });

  it("looks up a code of exactly 12 characters", async () => {
    serve({ "GET /lookup": [] });
    await pick("ABCDEFGHIJKL");
    await waitFor(() => expect(urls()).toEqual(["/api/lookup?network=mainnet&code=ABCDEFGHIJKL"]));
  });

  it("explains what is wrong with something that is not an asset", async () => {
    serve({});
    await pick("not an asset!");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter an asset code of up to 12 letters or digits, CODE:ISSUER, or a contract id starting with C.",
    );
    expect(calls()).toHaveLength(0);
  });
});
