import { expect, test } from "@playwright/test";

interface Fixtures {
  live: { contractId: string; holder: string };
}

/**
 * The dashboard follows the chain after the first pass: watch an asset with no history, have the
 * chain mint to a holder while the page is open, sync, and see the new holder and ledger. The
 * mint goes through the e2e server's test-only control endpoint (services/api/test/e2e-control.ts),
 * which pushes it onto the FakeChain the real API indexes.
 */
test("a mint pushed to the chain shows up after a sync", async ({ page, request }) => {
  const fixtures = (await (await request.get("/__e2e__/fixtures")).json()) as Fixtures;
  const { contractId, holder } = fixtures.live;

  const external: string[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if ((url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "127.0.0.1") {
      external.push(req.url());
    }
  });

  await page.goto("/");
  await page.getByRole("link", { name: "Create one" }).click();
  await page.getByLabel("Your name").fill("Chain Control");
  await page.getByLabel("Work email").fill("chain-control@concord.test");
  await page.getByLabel("Workspace name").fill("Chain Control Workspace");
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByRole("heading", { name: "Watched assets" })).toBeVisible();

  await page.getByRole("button", { name: "Watch asset" }).click();
  await page.getByLabel("Asset on Testnet").fill(contractId);
  await page.getByRole("button", { name: "Find" }).click();
  await expect(page.getByText(/^Contract token on /)).toBeVisible();
  await page.getByLabel("Display name").fill("Live Fund");
  await page.getByRole("button", { name: "Watch asset" }).click();

  await expect(page.getByRole("heading", { name: "Live Fund" })).toBeVisible();
  await expect(page.getByText(/Indexed to ledger/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/0 holders/)).toBeVisible();

  // 25 units at 7 decimals, to the fixture holder, on the next ledger.
  const pushed = await request.post("/__e2e__/chain/events", {
    data: { assetId: contractId, kind: "mint", to: holder, amount: "250000000" },
  });
  expect(pushed.status()).toBe(201);
  const { ledger } = (await pushed.json()) as { ledger: number };

  await page.getByRole("button", { name: "Sync" }).click();
  await expect(page.getByText(/1 holders/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(`Indexed to ledger ${ledger}`)).toBeVisible();

  // The control endpoint refuses what FakeChain could not represent.
  const rejected = await request.post("/__e2e__/chain/events", {
    data: { assetId: contractId, kind: "teleport", amount: "1" },
  });
  expect(rejected.status()).toBe(400);

  expect(external, "the test must not reach the network").toEqual([]);
});
