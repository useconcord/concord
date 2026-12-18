import { describe, expect, it } from "vitest";

// Vitest replaces a CSS import with an empty string, even with `?raw`, so the file is read from disk.
// The app's tsconfig does not load Node's types, so the two modules are imported by a name held in a
// variable and given the one signature each that is used here.
const [fs, url] = (await Promise.all(["node:fs", "node:url"].map((name) => import(/* @vite-ignore */ name)))) as [
  { readFileSync(path: string, encoding: "utf8"): string },
  { fileURLToPath(href: string): string },
];
// Not `new URL("./index.css", import.meta.url)`: Vite rewrites that form into a dev-server address.
const css = fs.readFileSync(url.fileURLToPath(import.meta.url.replace(/[^/]*$/, "index.css")), "utf8");

/**
 * Colour contrast of the design tokens, in both themes, without a browser.
 *
 * The tokens live in `index.css`: `:root` for the light theme and the same block inside
 * `@media (prefers-color-scheme: dark)`. This reads both, computes the WCAG 2.x contrast ratio of every
 * text and background pair the interface uses, and fails when one drops below its minimum, so an edit
 * to a token cannot quietly make text hard to read. The browser audit (`e2e/a11y.spec.ts`) checks
 * the same thing on rendered pages; this one runs in the unit tests and names the token.
 *
 * Three guards keep the list below honest:
 *  - each pair names the file and the class (or CSS declaration) that uses it, and the test fails if
 *    that text is no longer in the file, so a renamed class cannot leave a stale row behind;
 *  - both themes must define the same tokens, so a token added to one cannot silently inherit the
 *    other theme's value;
 *  - every `text-*` and `bg-*` token class found in the source must appear in some pair, so a
 *    component that starts using a colour nothing has checked fails here.
 */

const TEXT = 4.5; // WCAG 1.4.3, normal text. Nothing here is large text: the biggest is 18px semibold.
const NON_TEXT = 3; // WCAG 1.4.11, user interface components and focus indicators.

type Rgb = [number, number, number];
type Tokens = Record<string, Rgb>;

/** The text between the braces that follow `header`, matching nested braces. */
function blockAfter(source: string, header: RegExp): string {
  const found = header.exec(source);
  if (!found) throw new Error(`index.css has no block matching ${header}`);
  const open = source.indexOf("{", found.index);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) return source.slice(open + 1, i);
  }
  throw new Error(`index.css: the block after ${header} is not closed`);
}

function hex(value: string): Rgb {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
  if (short) return [1, 2, 3].map((i) => parseInt(`${short[i]}${short[i]}`, 16)) as Rgb;
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
  if (long) return [1, 2, 3].map((i) => parseInt(long[i] ?? "", 16)) as Rgb;
  throw new Error(
    `Colour "${value}" is not #rgb or #rrggbb. Teach this test the new format before using it in index.css.`,
  );
}

function tokens(block: string): Tokens {
  const found: Tokens = {};
  for (const [, name, value] of block.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    if (name && value) found[name] = hex(value.trim());
  }
  return found;
}

const THEMES: Record<"light" | "dark", Tokens> = {
  light: tokens(blockAfter(css, /^:root\s*\{/m)),
  dark: tokens(blockAfter(blockAfter(css, /@media \(prefers-color-scheme: dark\)\s*\{/), /:root\s*\{/)),
};

function luminance([r, g, b]: Rgb): number {
  const [lr, lg, lb] = [r, g, b].map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/** WCAG contrast ratio, 1 to 21. */
function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** `top` drawn at `alpha` over `under`, per channel, rounded the way a browser stores it. */
function blend(top: Rgb, under: Rgb, alpha: number): Rgb {
  return top.map((c, i) => Math.round(alpha * c + (1 - alpha) * (under[i] ?? 0))) as Rgb;
}

interface Pair {
  /** Where the pair shows up, in words. */
  use: string;
  /** File under `src/` that holds the class or declaration. */
  file: string;
  /** Text that must appear in `file`, verbatim: the class list or the CSS declaration that makes the pair. */
  classes: string;
  /** Token of the text, or of the outline for non-text pairs. */
  fg: string;
  /** Token of what it sits on. */
  bg: string;
  /** Lowest passing ratio. Defaults to the normal-text minimum. */
  min?: number;
  /** For an element drawn at partial opacity: the share that shows, and the token behind it. */
  fade?: { alpha: number; over: string };
}

/** Text and background colours the page itself offers: the page, a card or table, and a sunken panel. */
const SURFACES = ["bg", "surface", "sunken"] as const;

const COMPONENTS: Pair[] = [
  { use: "Badge, ok", file: "ui.tsx", classes: "bg-ok-bg text-ok", fg: "ok", bg: "ok-bg" },
  { use: "Badge, bad", file: "ui.tsx", classes: "bg-bad-bg text-bad", fg: "bad", bg: "bad-bg" },
  { use: "Badge, warn", file: "ui.tsx", classes: "bg-warn-bg text-warn", fg: "warn", bg: "warn-bg" },
  { use: "Badge, neutral", file: "ui.tsx", classes: "bg-sunken text-muted", fg: "muted", bg: "sunken" },
  { use: "ErrorNote", file: "ui.tsx", classes: "bg-bad-bg px-3 py-2 text-[13px] text-bad", fg: "bad", bg: "bad-bg" },
  {
    use: "Notice and IssueList",
    file: "ui.tsx",
    classes: "bg-warn-bg px-3 py-2 text-[13px] text-warn",
    fg: "warn",
    bg: "warn-bg",
  },
  { use: "Button, primary", file: "ui.tsx", classes: "bg-accent text-accent-ink", fg: "accent-ink", bg: "accent" },
  {
    use: "Button, primary, hovered over the page",
    file: "ui.tsx",
    classes: "hover:opacity-90",
    fg: "accent-ink",
    bg: "accent",
    fade: { alpha: 0.9, over: "bg" },
  },
  {
    use: "Button, primary, hovered over a card",
    file: "ui.tsx",
    classes: "hover:opacity-90",
    fg: "accent-ink",
    bg: "accent",
    fade: { alpha: 0.9, over: "surface" },
  },
  { use: "Button, quiet", file: "ui.tsx", classes: "bg-surface text-text", fg: "text", bg: "surface" },
  { use: "Button, quiet, hovered", file: "ui.tsx", classes: "hover:bg-sunken", fg: "text", bg: "sunken" },
  { use: "Button, danger", file: "ui.tsx", classes: "bg-surface text-bad", fg: "bad", bg: "surface" },
  { use: "Button, danger, hovered", file: "ui.tsx", classes: "hover:bg-bad-bg", fg: "bad", bg: "bad-bg" },
  { use: "Input text", file: "ui.tsx", classes: "bg-surface px-2.5 text-[13px] text-text", fg: "text", bg: "surface" },
  { use: "Input placeholder", file: "ui.tsx", classes: "placeholder:text-muted", fg: "muted", bg: "surface" },
  { use: "Body text", file: "index.css", classes: "color: var(--text);", fg: "text", bg: "bg" },
  { use: "Table column headings", file: "index.css", classes: "color: var(--muted);", fg: "muted", bg: "surface" },
  // WCAG 1.4.11: the focus outline must stand out from whatever it is drawn on.
  ...SURFACES.map((bg) => ({
    use: `Focus outline on ${bg}`,
    file: "index.css",
    classes: "outline: 2px solid var(--accent);",
    fg: "accent",
    bg,
    min: NON_TEXT,
  })),
];

/**
 * Text colours used on the page itself, checked against every surface they can land on. This is
 * wider than what any one screen does today, on purpose: a muted caption moved from a card into the
 * sunken sign-off panel should not need a new row.
 */
const INK: Array<{ use: string; file: string; classes: string; fg: string }> = [
  { use: "Body and heading text", file: "ui.tsx", classes: "text-text", fg: "text" },
  { use: "Hints, captions and empty states", file: "ui.tsx", classes: "text-muted", fg: "muted" },
  { use: "Links and hover accents", file: "Auth.tsx", classes: "text-accent", fg: "accent" },
  { use: "Field errors and negative figures", file: "ui.tsx", classes: "text-bad", fg: "bad" },
  { use: "Confirmations and positive figures", file: "Settings.tsx", classes: "text-ok", fg: "ok" },
  { use: "Warnings", file: "breaks.tsx", classes: "text-warn", fg: "warn" },
];

const PAIRS: Pair[] = [
  ...COMPONENTS,
  ...INK.flatMap((ink) => SURFACES.map((bg) => ({ ...ink, use: `${ink.use} on ${bg}`, bg }))),
];

/** Token classes that do not carry text, so no pair is needed. */
const NOT_A_TEXT_BACKGROUND: Record<string, string> = {
  line: "The 1px divider and the skeleton rules are shapes, not backgrounds for text.",
};

const sources: Record<string, string> = {
  "index.css": css,
  ...Object.fromEntries(
    Object.entries(
      import.meta.glob<string>(["./**/*.tsx", "!./**/*.test.tsx"], { query: "?raw", import: "default", eager: true }),
    ).map(([path, text]) => [path.replace(/^\.\//, ""), text]),
  ),
};

const label = (pair: Pair) =>
  `${pair.use}: ${pair.fg} on ${pair.bg}${pair.fade ? ` at ${pair.fade.alpha * 100}% over ${pair.fade.over}` : ""}`;

describe("contrast maths", () => {
  it("gives 21 for black on white and 1 for a colour on itself", () => {
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(contrast([120, 130, 140], [120, 130, 140])).toBeCloseTo(1, 5);
  });

  it("matches the published ratios for #767676 and #777777 on white", () => {
    // #767676 is the lightest grey that passes 4.5:1 on white, and #777777 is the next one that does not.
    expect(contrast(hex("#767676"), hex("#ffffff"))).toBeCloseTo(4.54, 2);
    expect(contrast(hex("#777777"), hex("#ffffff"))).toBeCloseTo(4.48, 2);
  });

  it("does not depend on the order of the two colours", () => {
    expect(contrast(hex("#1d4ed0"), hex("#fcfcfd"))).toBe(contrast(hex("#fcfcfd"), hex("#1d4ed0")));
  });

  it("reads three-digit colours", () => {
    expect(hex("#fff")).toEqual([255, 255, 255]);
    expect(hex("#0a8")).toEqual([0, 170, 136]);
  });

  it("refuses a colour format it cannot read, so a new format cannot pass by being skipped", () => {
    expect(() => hex("oklch(60% 0.1 250)")).toThrow(/not #rgb or #rrggbb/);
  });

  it("blends a colour over another by channel", () => {
    expect(blend([0, 0, 0], [200, 100, 50], 0.5)).toEqual([100, 50, 25]);
    expect(blend([10, 20, 30], [200, 200, 200], 1)).toEqual([10, 20, 30]);
  });
});

describe("design tokens", () => {
  it("are read from both themes", () => {
    expect(Object.keys(THEMES.light).length).toBeGreaterThan(10);
    expect(Object.keys(THEMES.dark).length).toBeGreaterThan(10);
  });

  it("are defined in the dark theme exactly as in the light one", () => {
    // A token missing from the dark block would inherit the light value, which is usually unreadable there.
    expect(Object.keys(THEMES.dark).sort()).toEqual(Object.keys(THEMES.light).sort());
  });
});

describe.each(Object.keys(THEMES) as Array<keyof typeof THEMES>)("colour contrast, %s theme", (theme) => {
  const t = THEMES[theme];

  it.each(PAIRS.map((pair) => [label(pair), pair] as const))("%s", (_name, pair) => {
    const fg = t[pair.fg];
    const bg = t[pair.bg];
    expect(fg, `--${pair.fg} is not defined in the ${theme} theme`).toBeDefined();
    expect(bg, `--${pair.bg} is not defined in the ${theme} theme`).toBeDefined();
    if (!fg || !bg) return;
    let ink = fg;
    let ground = bg;
    if (pair.fade) {
      const behind = t[pair.fade.over];
      expect(behind, `--${pair.fade.over} is not defined in the ${theme} theme`).toBeDefined();
      if (!behind) return;
      ink = blend(fg, behind, pair.fade.alpha);
      ground = blend(bg, behind, pair.fade.alpha);
    }
    const min = pair.min ?? TEXT;
    const ratio = contrast(ink, ground);
    expect(
      ratio,
      `${label(pair)} is ${ratio.toFixed(2)}:1 in the ${theme} theme; needs ${min}:1 (${pair.classes} in ${pair.file})`,
    ).toBeGreaterThanOrEqual(min);
  });
});

describe("the pair list", () => {
  it.each(PAIRS.map((pair) => [label(pair), pair] as const))("%s names text that is in the source", (_name, pair) => {
    const text = sources[pair.file];
    expect(text, `${pair.file} was not found under src/`).toBeDefined();
    expect(text, `"${pair.classes}" is no longer in ${pair.file}; update the pair "${pair.use}"`).toContain(
      pair.classes,
    );
  });

  it("covers every text and background colour class used in the source", () => {
    const names = Object.keys(THEMES.light).sort((a, b) => b.length - a.length);
    const alternatives = names.join("|");
    const usedAsText = new Set<string>();
    const usedAsBackground = new Set<string>();
    for (const [file, text] of Object.entries(sources)) {
      if (file === "index.css") continue;
      for (const [, kind, name] of text.matchAll(
        new RegExp(`(?<![\\w-])(?:[\\w-]+:)*(text|bg)-(${alternatives})(?![\\w-])`, "g"),
      )) {
        if (name) (kind === "text" ? usedAsText : usedAsBackground).add(name);
      }
    }
    const checkedAsText = new Set(PAIRS.map((pair) => pair.fg));
    const checkedAsBackground = new Set(PAIRS.map((pair) => pair.bg));
    const unchecked = [
      ...[...usedAsText].filter((name) => !checkedAsText.has(name)).map((name) => `text-${name}`),
      ...[...usedAsBackground]
        .filter((name) => !checkedAsBackground.has(name) && !(name in NOT_A_TEXT_BACKGROUND))
        .map((name) => `bg-${name}`),
    ];
    expect(unchecked, `Used in the source but in no pair: add them to COMPONENTS or INK`).toEqual([]);
    // The scan must find the classes it is looking for, or the check above proves nothing.
    expect(usedAsText.size).toBeGreaterThan(5);
    expect(usedAsBackground.size).toBeGreaterThan(5);
  });

  it("only exempts background tokens that exist", () => {
    for (const name of Object.keys(NOT_A_TEXT_BACKGROUND)) expect(THEMES.light[name]).toBeDefined();
  });
});
