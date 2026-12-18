import { expect, test } from "@playwright/test";

interface Fixtures {
  contractId: string;
  holder: string;
  registerCsv: string;
}

const DRAFT_NOTE = "Draft sign-off note that must survive session expiry";

/**
 * Pins session-expiry UX mid-form:
 * - Hash is unchanged after re-auth.
 * - No request is sent with the old cookie after the 401.
 * - Drafted sign-off note is restored after signing back in.
 *
 * Marked test.fixme until client-side sign-off draft preservation lands.
 */
test.fixme(
  "expired session mid-form returns to sign-in and preserves the drafted sign-off note",
  async ({ page, context, request }) => {
    const response = await request.get("/__e2e__/fixtures");
    expect(response.ok()).toBe(true);
    const fixtures = (await response.json()) as Fixtures;

    await page.goto("/");
    await page.getByRole("link", { name: "Create one" }).click();

    await page.getByLabel("Your name").fill("Session Expiry User");
    await page.getByLabel("Work email").fill("expiry@concord.test");
    await page.getByLabel("Workspace name").fill("Expiry Workspace");
    await page.getByLabel("Password").fill("correct horse battery");
    await page.getByRole("button", { name: "Create workspace" }).click();

    await expect(page.getByRole("heading", { name: "Watched assets" })).toBeVisible();

    await page.getByRole("button", { name: "Watch asset" }).click();
    await page.getByLabel("Asset on Testnet").fill(fixtures.contractId);
    await page.getByRole("button", { name: "Find" }).click();
    await expect(page.getByText(/^Contract token on /)).toBeVisible();
    await page.getByLabel("Display name").fill("Expiry Fund");
    await page.getByRole("button", { name: "Watch asset" }).click();

    const importButton = page.getByRole("button", { name: "Import and reconcile" });
    await expect(importButton).toBeVisible({ timeout: 30_000 });

    await page.getByLabel("Register export").setInputFiles({
      name: "register.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(fixtures.registerCsv),
    });
    await importButton.click();

    const breakRow = page.getByRole("row", { name: /Quantity mismatch/ }).first();
    await expect(breakRow).toBeVisible();
    await breakRow.getByRole("button", { name: "Review" }).click();
    await page.getByLabel("Note").fill(DRAFT_NOTE);

    const hashBeforeExpiry = await page.evaluate(() => location.hash);
    const cookiesBefore = await context.cookies();
    const oldSessionCookie = cookiesBefore.find((c) => c.name.includes("concord_session"))?.value;

    // Expire the session via the e2e test control endpoint (falling back to clearing cookies if unavailable).
    const expireRes = await request.post("/__e2e__/expire-sessions").catch(() => null);
    if (!expireRes || !expireRes.ok()) {
      await context.clearCookies();
    }

    let saw401 = false;
    const staleCookieRequests: string[] = [];
    page.on("response", (res) => {
      if (res.status() === 401) saw401 = true;
    });
    page.on("request", (req) => {
      if (!saw401 || !oldSessionCookie) return;
      const cookieHeader = req.headers()["cookie"] ?? "";
      if (cookieHeader.includes(oldSessionCookie)) {
        staleCookieRequests.push(`${req.method()} ${req.url()}`);
      }
    });

    await page.getByRole("button", { name: "Resolve" }).click();

    // Sign-in page appears after 401.
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    expect(staleCookieRequests).toEqual([]);

    // Sign back in and verify we return to the exact same hash with the draft note restored.
    await page.getByLabel("Work email").fill("expiry@concord.test");
    await page.getByLabel("Password").fill("correct horse battery");
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveURL(new RegExp(`${hashBeforeExpiry.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
    const reopenedRow = page.getByRole("row", { name: /Quantity mismatch/ }).first();
    await expect(reopenedRow).toBeVisible();
    await expect(page.getByLabel("Note")).toHaveValue(DRAFT_NOTE);
  },
);
