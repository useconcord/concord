import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

interface Fixtures {
  bond: { asset: string; holders: { amara: string; tunde: string; ngozi: string } };
}

const REGISTER = fileURLToPath(new URL("./fixtures/register.csv", import.meta.url));
const NOTE = "Not on the transfer agent's list after the 14 March redemption";

/**
 * The golden path, from a blank browser to a signed-off break, across the dashboard bundle, the API
 * and a scripted FakeChain. The chain has two holders of a classic asset, BOND: Amara with 100 units
 * and Tunde with 60. The register file in `fixtures/register.csv` says Amara 100, Tunde 80 and a third
 * holder, Ngozi, 25 who has nothing on chain. So the import must find three breaks: Tunde's quantity,
 * Ngozi who is not on chain, and the supply that falls 45 short of the register's total.
 *
 * Nothing leaves 127.0.0.1. A failure keeps a screenshot and a trace in `test-results/` (see
 * playwright.config.ts), and the whole walk has to finish inside a minute.
 */
test("watch BOND by CODE:ISSUER, import a register, see the breaks, and sign one off", async ({ page, request }) => {
  test.setTimeout(60_000);

  const response = await request.get("/__e2e__/fixtures");
  expect(response.ok()).toBe(true);
  const { bond } = (await response.json()) as Fixtures;

  // The file and the seeded chain are written apart, so say plainly when they drift.
  const registerCsv = readFileSync(REGISTER, "utf8");
  for (const [who, address] of Object.entries(bond.holders)) {
    expect(
      registerCsv,
      `fixtures/register.csv no longer names ${who} (${address}), the holder the e2e server seeds`,
    ).toContain(address);
  }

  const external: string[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if ((url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "127.0.0.1") {
      external.push(req.url());
    }
  });

  // A workspace of its own, so this walk does not depend on the smoke test having run.
  await page.goto("/");
  await page.getByRole("link", { name: "Create one" }).click();
  await page.getByLabel("Your name").fill("Golden Path");
  await page.getByLabel("Work email").fill("golden@concord.test");
  await page.getByLabel("Workspace name").fill("Golden Path Workspace");
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByRole("heading", { name: "Watched assets" })).toBeVisible();

  // Watch the asset the way its issuer writes it down.
  await page.getByRole("button", { name: "Watch asset" }).click();
  await page.getByLabel("Asset on Testnet").fill(bond.asset);
  await page.getByRole("button", { name: "Find" }).click();
  await expect(page.getByText(/^BOND on Testnet/)).toBeVisible();
  await expect(page.getByText(`Issued by ${bond.asset.split(":")[1]}`)).toBeVisible();
  await page.getByLabel("Display name").fill("Golden Bond");
  await page.getByRole("button", { name: "Watch asset" }).click();

  // The asset is recorded at once and indexed in the background: opening balances first, then events.
  await expect(page.getByRole("heading", { name: "Golden Bond" })).toBeVisible();
  await expect(page.getByText(/Indexed to ledger/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("2 holders")).toBeVisible();

  const sidebar = page.getByRole("navigation", { name: "Assets" });
  await expect(sidebar.getByRole("link", { name: "BOND" })).toBeVisible();

  await page.getByLabel("Register export").setInputFiles(REGISTER);
  await page.getByRole("button", { name: "Import and reconcile" }).click();

  // The breaks the register file was written to produce, and nothing for Amara, whose 100 matches.
  const quantity = page.getByRole("row", { name: /Quantity mismatch/ });
  const missing = page.getByRole("row", { name: /Not on chain/ });
  await expect(quantity).toHaveCount(1);
  await expect(missing).toHaveCount(1);
  await expect(page.getByRole("row", { name: /Supply mismatch/ })).toHaveCount(1);
  await expect(quantity).toContainText("60");
  await expect(quantity).toContainText("80");
  await expect(missing).toContainText("25");
  await expect(page.getByRole("row", { name: new RegExp(bond.holders.amara.slice(0, 5)) })).toHaveCount(0);
  await expect(sidebar.getByRole("link", { name: "BOND, 3 open breaks" })).toBeVisible();

  // Open one, write why, and resolve it.
  await missing.getByRole("button", { name: "Review" }).click();
  await expect(missing.getByRole("button", { name: "Close" })).toBeVisible();
  await page.getByLabel("Note").fill(NOTE);
  await page.getByRole("button", { name: "Resolve" }).click();

  await expect(missing.getByText("Resolved", { exact: true })).toBeVisible();
  await expect(quantity.getByText("Open", { exact: true })).toBeVisible();
  await expect(sidebar.getByRole("link", { name: "BOND, 2 open breaks" })).toBeVisible();

  // The count is the server's, not the page's: a reload throws away every bit of client state.
  await page.reload();
  await expect(sidebar.getByRole("link", { name: "BOND, 2 open breaks" })).toBeVisible();
  await expect(missing.getByText("Resolved", { exact: true })).toBeVisible();

  // The address of an open break is a link to it: a fresh page reopens the same run and break.
  await quantity.getByRole("button", { name: "Review" }).click();
  await expect(page).toHaveURL(/\?run=\d+&break=QUANTITY_MISMATCH:G/);
  const link = page.url();
  const pasted = await page.context().newPage();
  await pasted.goto(link);
  const reopened = pasted.getByRole("row", { name: /Quantity mismatch/ });
  await expect(reopened.getByRole("button", { name: "Close" })).toBeVisible();
  await expect(pasted.getByLabel("Note")).toBeInViewport();
  await pasted.close();

  // Selections replace the history entry, so Back to the tab restores the break.
  await page.getByRole("link", { name: "Holdings" }).click();
  await expect(page).toHaveURL(/\/holdings$/);
  await page.goBack();
  await expect(page).toHaveURL(link);
  await expect(quantity.getByRole("button", { name: "Close" })).toBeVisible();

  expect(external, "the golden path must not reach the network").toEqual([]);
});
