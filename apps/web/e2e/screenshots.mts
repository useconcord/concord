/**
 * Captures the README screenshots from a running Concord that holds the testnet practice asset.
 * It signs in to the workspace `pnpm demo:load` made, opens each screen in Chrome in both colour
 * schemes and writes docs/img/<screen>-<light|dark>.png. It saves nothing in the workspace: the
 * sign-off panel is opened and filled in, never submitted. See docs/screenshots.md.
 *
 *   node apps/web/e2e/screenshots.mts --url http://127.0.0.1:4400 --password '…'
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium, type Page } from "@playwright/test";

const MAX_BYTES = 200 * 1024;

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://127.0.0.1:4400" },
    email: { type: "string", default: "demo@example.org" },
    password: { type: "string" },
    out: { type: "string", default: resolve(import.meta.dirname, "../../../docs/img") },
  },
});
if (!values.password) throw new Error("give --password, the one used with pnpm demo:load");
const base = new URL(values.url).origin;

interface Shot {
  name: string;
  /** The fragment to open, given the practice fund's id. */
  path: (id: string) => string;
  /** Window height, for a screen that would otherwise be mostly empty. */
  height?: number;
  /** Brings the page to the state worth showing, and waits for it. */
  ready: (page: Page) => Promise<void>;
}

const tab = (name: string) => (id: string) => `#/a/${id}/${name}`;
const SHOTS: Shot[] = [
  {
    name: "overview",
    path: () => "#/",
    height: 480,
    ready: async (page) => {
      await page.getByRole("radio", { name: "Testnet" }).click();
      await page.getByRole("cell", { name: /ACMEF/ }).first().waitFor();
    },
  },
  {
    name: "reconciliation",
    path: tab("reconciliation"),
    ready: (page) => page.getByRole("cell", { name: "Supply mismatch", exact: true }).waitFor(),
  },
  {
    name: "sign-off",
    path: tab("reconciliation"),
    ready: async (page) => {
      await page
        .getByRole("row", { name: /Unrecorded movement/ })
        .getByRole("button", { name: "Review" })
        .click();
      await page.getByLabel("Note").fill("Transfer settled on chain; journal entry requested from the transfer agent.");
      await page.getByText("Loading events…").waitFor({ state: "detached" });
      await page.getByRole("heading", { name: "Breaks" }).evaluate((el) => el.scrollIntoView());
    },
  },
  {
    name: "corporate-action",
    path: tab("actions"),
    ready: async (page) => {
      await page
        .getByRole("button", { name: /dividend/i })
        .first()
        .click();
      await page.getByRole("heading", { name: "Entitlements" }).waitFor();
      await page.getByRole("heading", { name: /^Dividend/ }).evaluate((el) => el.scrollIntoView());
    },
  },
  {
    name: "controls",
    path: tab("controls"),
    ready: (page) => page.getByRole("cell", { name: "Uninstructed control", exact: true }).waitFor(),
  },
  {
    name: "export",
    path: tab("export"),
    ready: (page) => page.getByRole("button", { name: "Download audit pack" }).waitFor(),
  },
];

mkdirSync(values.out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const colorScheme of ["light", "dark"] as const) {
    const context = await browser.newContext({
      baseURL: base,
      colorScheme,
      reducedMotion: "reduce",
      // Form hints name the viewer's time zone; fix it so pictures do not depend on who took them.
      timezoneId: "UTC",
      locale: "en-GB",
    });
    const signin = await context.request.post("/api/auth/signin", {
      headers: { origin: base },
      data: { email: values.email, password: values.password },
    });
    if (!signin.ok()) throw new Error(`sign-in failed: ${signin.status()} ${await signin.text()}`);
    const { assets } = (await (await context.request.get("/api/overview")).json()) as {
      assets: Array<{ id: string; code: string; network: string }>;
    };
    const fund = assets.find((a) => a.code === "ACMEF" && a.network === "testnet");
    if (!fund) throw new Error("this workspace does not watch ACMEF on testnet; run pnpm demo:load first");

    for (const shot of SHOTS) {
      const page = await context.newPage();
      await page.setViewportSize({ width: 1280, height: shot.height ?? 900 });
      await page.goto(`/${shot.path(fund.id)}`);
      await shot.ready(page);
      await page.evaluate(() => document.fonts.ready);
      // Park the pointer and drop focus, so no hover or caret shows.
      await page.mouse.move(0, 0);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const png = await page.screenshot({ animations: "disabled" });
      const file = `${shot.name}-${colorScheme}.png`;
      if (png.length >= MAX_BYTES) throw new Error(`${file} is ${png.length} bytes; the limit is ${MAX_BYTES}`);
      writeFileSync(join(values.out, file), png);
      console.log(`${file.padEnd(28)} ${Math.round(png.length / 1024)} KB`);
      await page.close();
    }
    await context.close();
  }
} finally {
  await browser.close();
}
