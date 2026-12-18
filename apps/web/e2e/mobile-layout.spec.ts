import { expect, test, type Page } from "@playwright/test";

interface Fixtures {
  contractId: string;
  holder: string;
  registerCsv: string;
}

/** A phone: the narrowest width the dashboard is meant to work at. */
const PHONE = { width: 375, height: 812 };
/** WCAG 2.2's minimum target size, and the smallest a control may be here. */
const MIN_CONTROL_PX = 24;

/** The asset page heading is the name followed by a network badge. */
const ASSET_HEADING = /^Mobile Fund/;

/**
 * Buttons known to be shorter than the minimum, by their text. "Blank template" is a 16px text
 * link beside the CSV upload fields (TemplateLink in ui.tsx), not a Button; making it taller is a
 * change to that component, not to this test. Add to this list only with a reason.
 */
const KNOWN_SHORT = new Set(["Blank template"]);

const TABS = ["reconciliation", "holdings", "actions", "controls", "events", "export"] as const;

test.use({ viewport: PHONE });

interface Layout {
  pageWidth: number;
  viewportWidth: number;
  bodyWidth: number;
  /** Tables with no scrolling ancestor between them and the page. */
  unwrapped: string[];
  /** Tables wider than the wrapper that holds them, and whether that wrapper can scroll. */
  overflowing: Array<{ wrapper: number; table: number; scrolls: boolean }>;
  /** Visible buttons shorter than the minimum, by their text. */
  short: Array<{ text: string; height: number }>;
}

/** Everything the layout checks need, read in one pass inside the page. */
function measure(page: Page, min: number): Promise<Layout> {
  return page.evaluate((minHeight) => {
    const scrolls = (el: Element) => /(auto|scroll)/.test(getComputedStyle(el).overflowX);
    const unwrapped: string[] = [];
    const overflowing: Layout["overflowing"] = [];
    for (const table of Array.from(document.querySelectorAll("table"))) {
      let wrapper: HTMLElement | null = table.parentElement;
      while (wrapper && !scrolls(wrapper)) wrapper = wrapper.parentElement;
      if (!wrapper || wrapper === document.body || wrapper === document.documentElement) {
        unwrapped.push(table.className || "table");
        continue;
      }
      if (table.scrollWidth > wrapper.clientWidth) {
        const before = wrapper.scrollLeft;
        wrapper.scrollLeft = wrapper.scrollWidth;
        const moved = wrapper.scrollLeft > before;
        wrapper.scrollLeft = before;
        overflowing.push({ wrapper: wrapper.clientWidth, table: table.scrollWidth, scrolls: moved });
      }
    }
    const short: Layout["short"] = [];
    for (const button of Array.from(document.querySelectorAll("button"))) {
      const box = button.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (box.height < minHeight) short.push({ text: (button.textContent ?? "").trim() || button.title, height: Math.round(box.height) });
    }
    return {
      pageWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
      bodyWidth: document.body.scrollWidth,
      unwrapped,
      overflowing,
      short,
    };
  }, min);
}

function unexpectedlyShort(layout: Layout) {
  return layout.short.filter((b) => !KNOWN_SHORT.has(b.text));
}

async function settled(page: Page, heading: string | RegExp) {
  await expect(page.getByRole("heading", { name: heading }).first()).toBeVisible();
  await expect(page.getByLabel("Loading")).toHaveCount(0);
}

test.describe("mobile layout at 375x812", () => {
  let assetId = "";
  let assetName = "";
  let holder = "";

  test.beforeEach(async ({ page, request, baseURL }) => {
    const fixtures = (await (await request.get("/__e2e__/fixtures")).json()) as Fixtures;
    holder = fixtures.holder;
    assetName = "Mobile Fund";

    // The API only accepts a state-changing request that says it came from the dashboard's own origin.
    const headers = { origin: baseURL! };

    // A fresh workspace each time, set up through the API so the checks below start on real data:
    // a watched asset with a holder at a 56-character address, and a register that disagrees with
    // the chain, which gives the break table and the positions table something to hold.
    const email = `mobile-${Date.now()}-${Math.floor(Math.random() * 1e6)}@concord.test`;
    const signup = await page.request.post("/api/auth/signup", {
      headers,
      data: { email, name: "Mobile User", password: "correct horse battery", orgName: "Mobile Workspace" },
    });
    expect(signup.ok(), `signup: ${signup.status()} ${await signup.text()}`).toBe(true);
    const watched = await page.request.post("/api/assets", {
      headers,
      data: { network: "testnet", asset: fixtures.contractId, name: assetName },
    });
    expect(watched.ok(), `watch: ${watched.status()} ${await watched.text()}`).toBe(true);
    assetId = ((await watched.json()) as { id: string }).id;
    await expect
      .poll(async () => ((await (await page.request.get(`/api/assets/${assetId}`)).json()) as { state: string }).state, { timeout: 30_000 })
      .toBe("ready");
    const imported = await page.request.post(`/api/assets/${assetId}/registers`, {
      headers,
      data: { csv: fixtures.registerCsv, asOf: new Date().toISOString(), source: "register.csv" },
    });
    expect(imported.ok(), `register: ${imported.status()} ${await imported.text()}`).toBe(true);
  });

  test("overview and settings do not scroll sideways", async ({ page }) => {
    for (const [hash, heading] of [
      ["#/", "Watched assets"],
      ["#/settings", "Settings"],
    ] as const) {
      await page.goto(`/${hash}`);
      await settled(page, heading);
      const layout = await measure(page, MIN_CONTROL_PX);
      expect(layout.pageWidth, `${hash}: the page is wider than the screen`).toBeLessThanOrEqual(layout.viewportWidth);
      expect(layout.bodyWidth, `${hash}: the body is wider than the screen`).toBeLessThanOrEqual(layout.viewportWidth);
      expect(layout.unwrapped, `${hash}: tables outside a scrolling wrapper`).toEqual([]);
      expect(unexpectedlyShort(layout), `${hash}: buttons under ${MIN_CONTROL_PX}px tall`).toEqual([]);
      expect(await page.evaluate(() => window.scrollX)).toBe(0);
    }
  });

  for (const tab of TABS) {
    test(`the ${tab} tab does not scroll sideways, and its tables scroll inside their wrapper`, async ({ page }) => {
      await page.goto(`/#/a/${assetId}/${tab}`);
      await settled(page, ASSET_HEADING);
      const layout = await measure(page, MIN_CONTROL_PX);

      expect(layout.pageWidth, "the page is wider than the screen").toBeLessThanOrEqual(layout.viewportWidth);
      expect(layout.bodyWidth, "the body is wider than the screen").toBeLessThanOrEqual(layout.viewportWidth);
      expect(layout.unwrapped, "tables outside a scrolling wrapper").toEqual([]);
      for (const wide of layout.overflowing) {
        expect(wide.scrolls, `a table ${wide.table}px wide in a ${wide.wrapper}px wrapper must scroll inside it`).toBe(true);
        expect(wide.wrapper, "the wrapper must fit the screen").toBeLessThanOrEqual(layout.viewportWidth);
      }
      expect(unexpectedlyShort(layout), `buttons under ${MIN_CONTROL_PX}px tall`).toEqual([]);
      expect(await page.evaluate(() => window.scrollX)).toBe(0);
    });
  }

  test("the reconciliation tab holds a wide break table and scrolls it inside its wrapper", async ({ page }) => {
    await page.goto(`/#/a/${assetId}/reconciliation`);
    await settled(page, ASSET_HEADING);
    const breaks = page.getByRole("row", { name: /Quantity mismatch/ }).first();
    await expect(breaks).toBeVisible();

    const layout = await measure(page, MIN_CONTROL_PX);
    expect(layout.overflowing.length, "at least one table is wider than the screen").toBeGreaterThan(0);

    const wrapper = breaks.locator("xpath=ancestor::div[contains(@class,'overflow-x-auto')][1]");
    const sizes = await wrapper.evaluate((el) => ({ client: el.clientWidth, scroll: el.scrollWidth }));
    expect(sizes.scroll).toBeGreaterThan(sizes.client);

    await wrapper.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
    });
    expect(await wrapper.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    // Scrolling the table moved the table, not the page.
    expect(await page.evaluate(() => window.scrollX)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
  });

  test("a long address stays inside the screen", async ({ page }) => {
    await page.goto(`/#/a/${assetId}/holdings`);
    await settled(page, ASSET_HEADING);
    await expect(page.getByTitle(new RegExp(holder))).toBeVisible();
    const box = await page.getByTitle(new RegExp(holder)).first().boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x + box!.width).toBeLessThanOrEqual(PHONE.width);
  });

  test("the section tabs scroll sideways inside their own bar, and the last one is reachable", async ({ page }) => {
    await page.goto(`/#/a/${assetId}/reconciliation`);
    await settled(page, ASSET_HEADING);
    const bar = page.getByRole("navigation", { name: "Sections" });
    await expect(bar).toBeVisible();

    const overflowX = await bar.evaluate((el) => getComputedStyle(el).overflowX);
    expect(overflowX).toMatch(/auto|scroll/);

    // Six tabs do not fit in 375px on one line, so the bar has to scroll rather than wrap them.
    const before = await bar.evaluate((el) => ({ client: el.clientWidth, scroll: el.scrollWidth }));
    expect(before.client).toBeLessThanOrEqual(PHONE.width);
    expect(before.scroll).toBeGreaterThan(before.client);
    // Tabs stretch to the tallest one, so their heights prove nothing: count the lines of text in each.
    const lines = await bar.getByRole("link").evaluateAll((els) =>
      els.map((el) => {
        // Only the label's own text: the badge beside it is a box and sits a pixel off the text baseline.
        const tops = new Set<number>();
        for (const node of Array.from(el.childNodes)) {
          if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const rect of Array.from(range.getClientRects())) if (rect.width > 0) tops.add(Math.round(rect.top));
        }
        return tops.size;
      }),
    );
    expect(lines, "each tab label stays on one line").toEqual(lines.map(() => 1));

    const last = bar.getByRole("link", { name: "Audit export" });
    await last.scrollIntoViewIfNeeded();
    const edge = await last.evaluate((el) => el.getBoundingClientRect().right);
    expect(edge).toBeLessThanOrEqual(PHONE.width);
    expect(await page.evaluate(() => window.scrollX)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);

    await last.click();
    await expect(page).toHaveURL(new RegExp(`#/a/${assetId}/export$`));
    await expect(last).toHaveAttribute("aria-current", "page");
  });
});
