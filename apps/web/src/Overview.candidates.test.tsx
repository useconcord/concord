import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Candidate, Network } from "./api";
import { Overview } from "./Overview";
import { mockApi, type MockApi } from "./test/mockApi";

/**
 * A code can be issued by anyone, so the lookup answers with a table of issuers and the person
 * picks one. Picking the wrong row watches the wrong asset, so the table, its order and what
 * "Choose" carries into the confirm panel are pinned here. The form is not exported, so it is
 * opened through Overview, as a person does.
 */

const ISSUER_A = "GDKRY7GNU3CJQX6FMT2BIPW5ELSZAHOV4DKRY7GNU3CJQX6FMT2BIPW5";
const ISSUER_B = "GBQM3WJ2OS5LZ4HRK6TDXNYPV7CEA2FUIGBQM3WJ2OS5LZ4HRK6TDXNY";
const CONTRACT = "CLQV27EJOTY5CHMRW3AFKPUZ6DINSX4BGLQV27EJOTY5CHMRW3AFKPUZ";

const controlled: Candidate = {
  asset: `BENJI:${ISSUER_A}`,
  code: "BENJI",
  issuer: ISSUER_A,
  contractId: CONTRACT,
  trustlines: 1234567,
  authorizedUnits: "5000000.5000000",
  authRequired: true,
  authRevocable: false,
  clawbackEnabled: true,
};

const open: Candidate = {
  asset: `BENJI:${ISSUER_B}`,
  code: "BENJI",
  issuer: ISSUER_B,
  contractId: CONTRACT,
  trustlines: 42,
  authorizedUnits: "100.0000000",
  authRequired: false,
  authRevocable: false,
  clawbackEnabled: false,
};

const short = (v: string) => `${v.slice(0, 5)}…${v.slice(-5)}`;

let mock: MockApi | undefined;

function serve(answer: Candidate[]) {
  mock?.cleanup();
  mock = mockApi({ "GET /lookup": () => answer });
  return mock;
}

beforeEach(() => {
  location.hash = "#/";
});

afterEach(() => {
  mock?.cleanup();
  mock = undefined;
  vi.restoreAllMocks();
});

async function search(code: string, network: Network = "mainnet") {
  const user = userEvent.setup();
  render(<Overview assets={[]} network={network} onChange={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "Watch asset" }));
  await user.type(screen.getByLabelText(/^Asset on/), code);
  await user.click(screen.getByRole("button", { name: "Find" }));
  return user;
}

/** The body rows of the table, one array of cell texts per row. */
function rows() {
  const table = screen.getByRole("table");
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((r) => within(r).getAllByRole("cell"));
}

describe("WatchForm: the table of issuers", () => {
  it("lists the issuers in the order the server gave them", async () => {
    serve([controlled, open]);
    await search("BENJI");
    await screen.findByRole("table");

    const issuers = rows().map((cells) => cells[0]?.textContent);
    expect(issuers).toEqual([short(ISSUER_A), short(ISSUER_B)]);
  });

  it("keeps the server's order when it is the other way round", async () => {
    serve([open, controlled]);
    await search("BENJI");
    await screen.findByRole("table");

    expect(rows().map((cells) => cells[0]?.textContent)).toEqual([short(ISSUER_B), short(ISSUER_A)]);
  });

  it("has the columns a person picks by", async () => {
    serve([controlled, open]);
    await search("BENJI");
    await screen.findByRole("table");

    const heads = within(screen.getByRole("table"))
      .getAllByRole("columnheader")
      .map((h) => h.textContent);
    expect(heads).toEqual(["Issuer", "Holders' trustlines", "Units authorised", "Issuer controls", ""]);
  });

  it("writes each trustline count the way toLocaleString does", async () => {
    serve([controlled, open]);
    await search("BENJI");
    await screen.findByRole("table");

    const [first, second] = rows();
    expect(first?.[1]?.textContent).toBe((1234567).toLocaleString());
    expect(second?.[1]?.textContent).toBe((42).toLocaleString());
    // Not the raw number, so a large count is grouped on any machine that groups.
    if ((1234567).toLocaleString() !== "1234567") expect(first?.[1]?.textContent).not.toBe("1234567");
  });

  it("shows the units authorised grouped, without trailing zeros", async () => {
    serve([controlled, open]);
    await search("BENJI");
    await screen.findByRole("table");

    const [first, second] = rows();
    expect(first?.[2]?.textContent).toBe("5,000,000.5");
    expect(second?.[2]?.textContent).toBe("100");
  });

  it("names each controlled issuer's flags, and says so when there are none", async () => {
    serve([controlled, open]);
    await search("BENJI");
    await screen.findByRole("table");

    const [first, second] = rows();
    const flags = within(first?.[3] as HTMLElement);
    expect(flags.getByText("Approval required")).toBeInTheDocument();
    expect(flags.getByText("Clawback")).toBeInTheDocument();
    expect(flags.queryByText("Freezable")).toBeNull();
    expect(flags.queryByText("No issuer controls")).toBeNull();

    expect(second?.[3]?.textContent).toBe("No issuer controls");
    expect(within(second?.[3] as HTMLElement).queryByText("Approval required")).toBeNull();
    expect(within(second?.[3] as HTMLElement).queryByText("Clawback")).toBeNull();
  });

  it("shows Freezable for an issuer that can freeze, and nothing for the other two flags", async () => {
    serve([{ ...open, authRevocable: true }]);
    await search("BENJI");
    await screen.findByRole("table");

    const cell = within(rows()[0]?.[3] as HTMLElement);
    expect(cell.getByText("Freezable")).toBeInTheDocument();
    expect(cell.queryByText("Approval required")).toBeNull();
    expect(cell.queryByText("Clawback")).toBeNull();
  });

  it("gives every row its own Choose button", async () => {
    serve([controlled, open]);
    await search("BENJI");
    await screen.findByRole("table");

    for (const cells of rows())
      expect(within(cells[4] as HTMLElement).getByRole("button", { name: "Choose" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Choose" })).toHaveLength(2);
  });

  it("says how many issuers use the code: one, or several", async () => {
    serve([controlled]);
    await search("BENJI");
    expect(await screen.findByText(/^One issuer uses this code\./)).toBeInTheDocument();
    expect(screen.queryByText(/issuers use this code/)).toBeNull();
  });

  it("counts the issuers when there are several", async () => {
    serve([controlled, open]);
    await search("BENJI");
    expect(await screen.findByText(/^2 issuers use this code\./)).toBeInTheDocument();
  });
});

describe("WatchForm: choosing an issuer", () => {
  it("carries the chosen row into the confirm panel, as 'Issued by <issuer>'", async () => {
    serve([controlled, open]);
    const user = await search("BENJI");
    await screen.findByRole("table");

    await user.click(within(rows()[1]?.[4] as HTMLElement).getByRole("button", { name: "Choose" }));

    expect(screen.getByText("BENJI")).toBeInTheDocument();
    expect(screen.getByText("on Mainnet")).toBeInTheDocument();
    expect(screen.getByText(`Issued by ${ISSUER_B}`)).toBeInTheDocument();
    expect(screen.queryByText(`Issued by ${ISSUER_A}`)).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("button", { name: "Watch asset" })).toBeInTheDocument();
  });

  it("carries the first row when the first is chosen", async () => {
    serve([controlled, open]);
    const user = await search("BENJI");
    await screen.findByRole("table");

    await user.click(within(rows()[0]?.[4] as HTMLElement).getByRole("button", { name: "Choose" }));

    expect(screen.getByText(`Issued by ${ISSUER_A}`)).toBeInTheDocument();
    expect(screen.queryByText(`Issued by ${ISSUER_B}`)).toBeNull();
  });

  it("watches the chosen row's asset, not another", async () => {
    mock?.cleanup();
    mock = mockApi({ "GET /lookup": () => [controlled, open], "POST /assets": () => ({ id: "ast_1" }) });
    const user = await search("BENJI");
    await screen.findByRole("table");
    await user.click(within(rows()[1]?.[4] as HTMLElement).getByRole("button", { name: "Choose" }));
    await user.click(screen.getByRole("button", { name: "Watch asset" }));

    await waitFor(() => expect(mock?.calls.some((c) => c.method === "POST" && c.path === "/assets")).toBe(true));
    const post = mock?.calls.find((c) => c.method === "POST" && c.path === "/assets");
    expect(post?.body).toEqual({ network: "mainnet", asset: open.asset, ignore: [] });
  });

  it("returns to the search with the query kept, and the issuers listed again, on 'Choose another'", async () => {
    serve([controlled, open]);
    const user = await search("BENJI");
    await screen.findByRole("table");
    await user.click(within(rows()[0]?.[4] as HTMLElement).getByRole("button", { name: "Choose" }));
    expect(screen.queryByRole("table")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Choose another" }));

    expect(screen.getByLabelText(/^Asset on/)).toHaveValue("BENJI");
    expect(screen.getByRole("button", { name: "Find" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose another" })).toBeNull();
    expect(rows().map((cells) => cells[0]?.textContent)).toEqual([short(ISSUER_A), short(ISSUER_B)]);
    // Going back asks the server nothing.
    expect(mock?.calls).toHaveLength(1);
  });

  it("can then choose the other issuer", async () => {
    serve([controlled, open]);
    const user = await search("BENJI");
    await screen.findByRole("table");
    await user.click(within(rows()[0]?.[4] as HTMLElement).getByRole("button", { name: "Choose" }));
    await user.click(screen.getByRole("button", { name: "Choose another" }));
    await user.click(within(rows()[1]?.[4] as HTMLElement).getByRole("button", { name: "Choose" }));

    expect(screen.getByText(`Issued by ${ISSUER_B}`)).toBeInTheDocument();
    expect(screen.queryByText(`Issued by ${ISSUER_A}`)).toBeNull();
  });
});

describe("WatchForm: no asset has the code", () => {
  it("says so on Mainnet, naming the code in capitals", async () => {
    serve([]);
    await search("nope");

    expect(await screen.findByText(/No asset with the code NOPE exists on Mainnet\./)).toBeInTheDocument();
    expect(screen.getByText(/Codes are case-sensitive\./)).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: "Choose" })).toBeNull();
  });

  it("names the network the workspace is on", async () => {
    serve([]);
    await search("nope", "testnet");

    expect(await screen.findByText(/No asset with the code NOPE exists on Testnet\./)).toBeInTheDocument();
    expect(screen.queryByText(/exists on Mainnet/)).toBeNull();
  });

  it("is not an error: no alert, and the search box still has the query", async () => {
    serve([]);
    await search("nope");

    await screen.findByText(/No asset with the code/);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText(/^Asset on/)).toHaveValue("nope");
  });

  it("stops saying so once something is found", async () => {
    mock?.cleanup();
    let answer: Candidate[] = [];
    mock = mockApi({ "GET /lookup": () => answer });
    const user = await search("BENJI");
    await screen.findByText(/No asset with the code BENJI/);

    answer = [open];
    await user.click(screen.getByRole("button", { name: "Find" }));

    await screen.findByRole("table");
    expect(screen.queryByText(/No asset with the code/)).toBeNull();
  });
});
