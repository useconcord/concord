import axe, { type ImpactValue, type Result, type RunOptions } from "axe-core";
import { expect } from "vitest";

/**
 * Accessibility assertions for component tests, on top of `axe-core`.
 *
 * `e2e/a11y.spec.ts` runs the same engine in a real browser, but only on the screens it can reach
 * through mocked routes and only for serious and critical findings. This runs in jsdom, on any
 * component a test can render, and counts every impact level, so a screen that gains an unlabelled
 * control or an empty table header fails a unit test and not a later browser run.
 *
 * jsdom does not lay a page out or load the stylesheet, so two things cannot be judged here and are
 * covered elsewhere: colour contrast (`color-contrast` is switched off) and anything that depends on
 * where an element ends up on screen. Everything else axe checks in a document runs. Pass `document`
 * instead of a container to include the rules that judge a whole page, such as one `main` landmark.
 *
 * A finding that cannot be fixed in the same change is listed in `known`, by rule id, with the issue
 * that tracks it and how many elements it affects. It is excused for that call only, and only while
 * the count stays the same: a new occurrence fails, and so does a fixed one, which is the prompt to
 * delete the entry. There is no way to switch a rule off for every screen.
 */

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"];

/** Rules that need a laid-out, styled page, which jsdom is not. */
const NEEDS_A_BROWSER = ["color-contrast"];

export interface KnownViolation {
  /** What is wrong and the link to the issue that tracks it. */
  issue: string;
  /** How many elements the rule flags today. */
  count: number;
}

export interface ExpectNoViolations {
  /** Rule id to the tracked defect. Excused for this call only. */
  known?: Record<string, KnownViolation>;
}

/** What a finding looks like in a failure message: the rule, who it hurts, and where it is. */
function describe(violation: Result): string {
  const where = violation.nodes
    .map((node) => `    ${node.target.join(" ")}\n      ${node.html.replace(/\s+/g, " ").slice(0, 160)}`)
    .join("\n");
  const impact: ImpactValue | undefined = violation.impact;
  return `  ${violation.id} (${impact ?? "no impact given"}): ${violation.help}\n    ${violation.helpUrl}\n${where}`;
}

/** Runs axe on `container` (pass `document` to include page-level rules) and returns what it found, with `known` rules split out. */
export async function findViolations(
  container: Element | Document,
  { known = {} }: ExpectNoViolations = {},
): Promise<{ blocking: Result[]; excused: Result[]; changed: string[] }> {
  const options: RunOptions = {
    runOnly: { type: "tag", values: TAGS },
    rules: Object.fromEntries(NEEDS_A_BROWSER.map((id) => [id, { enabled: false }])),
  };
  const { violations } = await axe.run(container, options);
  const excused = violations.filter((v) => v.id in known);
  const blocking = violations.filter((v) => !(v.id in known));
  const changed = Object.entries(known).flatMap(([id, { count }]) => {
    const found = violations.find((v) => v.id === id)?.nodes.length ?? 0;
    return found === count ? [] : [`${id}: ${count} listed, ${found} found`];
  });
  return { blocking, excused, changed };
}

/**
 * Fails when axe finds a violation inside `container` that is not listed in `known`, or when a
 * listed rule found nothing. Await it: `await expectNoViolations(container)`.
 */
export async function expectNoViolations(
  container: Element | Document,
  options: ExpectNoViolations = {},
): Promise<void> {
  const { blocking, changed } = await findViolations(container, options);
  const lines: string[] = [];
  if (blocking.length > 0) {
    lines.push(
      `${blocking.length} accessibility violation${blocking.length === 1 ? "" : "s"}:`,
      ...blocking.map(describe),
    );
  }
  if (changed.length > 0) {
    lines.push(`A known violation changed, so update or remove it in \`known\` (${changed.join("; ")})`);
  }
  expect(lines.join("\n"), lines.join("\n")).toBe("");
}
