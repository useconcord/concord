/**
 * Helpers for .github/workflows/release.yml. Runs on Node 24 as it is, with no build step and no
 * dependencies, so the release job needs nothing installed to use it.
 *
 *   node scripts/release.mts check <tag>          The tag is a semver tag and every package.json
 *                                                 listed in docs/MAINTAINERS.md carries that version.
 *   node scripts/release.mts notes <tag> [<from>] Release notes for the commits since the previous
 *                                                 release (or since <from>), grouped by Conventional
 *                                                 Commit type.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The files whose "version" must equal the tag, as listed in docs/MAINTAINERS.md, "Release Checklist". */
export const VERSIONED_FILES = [
  "package.json",
  "packages/core/package.json",
  "services/api/package.json",
  "apps/web/package.json",
];

const TAG =
  /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?$/;

export interface Version {
  major: number;
  minor: number;
  patch: number;
  /** Dot-separated pre-release identifiers; empty for a stable release. */
  pre: string[];
}

/** "v1.2.3" or "v1.2.3-rc.1" as a version, or undefined if it is not a semver tag. */
export function parseTag(tag: string): Version | undefined {
  const m = TAG.exec(tag);
  if (!m) return undefined;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ? m[4].split(".") : [] };
}

/** Semver precedence: negative when a comes before b. A pre-release comes before its release. */
export function compareVersions(a: Version, b: Version): number {
  for (const key of ["major", "minor", "patch"] as const) {
    if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
  }
  if (a.pre.length === 0 || b.pre.length === 0) return a.pre.length === b.pre.length ? 0 : a.pre.length === 0 ? 1 : -1;
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i];
    const y = b.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) return Number(x) < Number(y) ? -1 : 1;
    if (xn !== yn) return xn ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** What a tag must read in package.json: the tag without its leading "v". */
export function versionOf(tag: string): string {
  return tag.replace(/^v/, "");
}

/**
 * Every problem that stops this tag from being released, empty when there is none. `read` returns
 * the "version" of a package.json, or undefined when the file has none.
 */
export function checkTag(tag: string, read: (file: string) => string | undefined): string[] {
  if (!parseTag(tag)) {
    return [`"${tag}" is not a release tag: it must look like v1.2.3, or v1.2.3-rc.1 for a pre-release.`];
  }
  const want = versionOf(tag);
  const problems: string[] = [];
  for (const file of VERSIONED_FILES) {
    let got: string | undefined;
    try {
      got = read(file);
    } catch (error) {
      problems.push(`${file} could not be read: ${(error as Error).message}`);
      continue;
    }
    if (got === undefined) problems.push(`${file} has no "version"; the tag ${tag} needs "${want}".`);
    else if (got !== want) problems.push(`${file} says "${got}"; the tag ${tag} needs "${want}".`);
  }
  return problems;
}

export interface Commit {
  hash: string;
  subject: string;
  body: string;
}

interface Entry {
  type: string;
  scope: string | undefined;
  text: string;
  breaking: string | undefined;
}

/** `feat(api)!: add a thing` as its parts; anything that is not a Conventional Commit has type "other". */
export function parseCommit(commit: Commit): Entry {
  const m = /^([A-Za-z]+)(?:\(([^)\s][^)]*)\))?(!)?:\s+(\S.*)$/.exec(commit.subject);
  // The note runs to the next blank line or the end of the message, and may wrap over several lines.
  const note = /^BREAKING[ -]CHANGE:\s*(\S[\s\S]*?)(?=\n\s*\n|(?![\s\S]))/m
    .exec(commit.body)?.[1]
    ?.replace(/\s*\n\s*/g, " ")
    .trim();
  if (!m) return { type: "other", scope: undefined, text: commit.subject, breaking: note };
  const breaking = m[3] ? (note ?? m[4]) : note;
  return { type: m[1]!.toLowerCase(), scope: m[2], text: m[4]!, breaking };
}

/** The sections, in the order they are printed, with the commit types each one takes. */
const SECTIONS: Array<{ title: string; types: string[] }> = [
  { title: "Features", types: ["feat"] },
  { title: "Fixes", types: ["fix"] },
  { title: "Performance", types: ["perf"] },
  { title: "Refactoring", types: ["refactor"] },
  { title: "Documentation", types: ["docs"] },
  { title: "Tests", types: ["test"] },
  { title: "Build and CI", types: ["build", "ci"] },
];
const OTHER = "Other changes";

const line = (entry: Entry) => `- ${entry.scope ? `**${entry.scope}:** ` : ""}${entry.text}`;

/** Release notes: breaking changes first, then one section per commit type, empty ones left out. */
export function renderNotes(
  commits: Commit[],
  context: { tag: string; previous?: string | undefined; repository?: string | undefined },
): string {
  const entries = commits.map(parseCommit);
  const out: string[] = [];
  const breaking = entries.filter((e) => e.breaking !== undefined);
  if (breaking.length > 0) {
    out.push(
      "### Breaking changes",
      "",
      ...breaking.map((e) => `- ${e.scope ? `**${e.scope}:** ` : ""}${e.breaking}`),
      "",
    );
  }
  const named = new Set(SECTIONS.flatMap((s) => s.types));
  const groups = [...SECTIONS, { title: OTHER, types: [] as string[] }];
  for (const group of groups) {
    const members = entries.filter((e) => (group.title === OTHER ? !named.has(e.type) : group.types.includes(e.type)));
    if (members.length === 0) continue;
    out.push(`### ${group.title}`, "", ...members.map(line), "");
  }
  if (entries.length === 0) out.push("No changes since the previous release.", "");
  if (context.repository && context.previous) {
    out.push(
      `**Full changelog:** https://github.com/${context.repository}/compare/${context.previous}...${context.tag}`,
      "",
    );
  }
  return out.join("\n").trimEnd() + "\n";
}

/** Tags that are releases, as [tag, version] pairs. */
function releaseTags(tags: string[]): Array<[string, Version]> {
  return tags.flatMap((tag) => {
    const version = parseTag(tag);
    return version ? [[tag, version] as [string, Version]] : [];
  });
}

/**
 * The release this one follows: the newest earlier version among the tags in its history. A stable
 * release is compared with the previous stable one, so its notes cover everything since then,
 * including the release candidates in between; a pre-release is compared with whatever came before.
 */
export function previousTag(tag: string, tags: string[], isAncestor: (older: string) => boolean): string | undefined {
  const current = parseTag(tag);
  if (!current) return undefined;
  return releaseTags(tags)
    .filter(([name, version]) => name !== tag && compareVersions(version, current) < 0)
    .filter(([, version]) => current.pre.length > 0 || version.pre.length === 0)
    .filter(([name]) => isAncestor(name))
    .sort((a, b) => compareVersions(b[1], a[1]))[0]?.[0];
}

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function commitsBetween(from: string | undefined, to: string): Commit[] {
  const range = from ? `${from}..${to}` : to;
  const raw = git("log", "--no-merges", "--format=%H%x1f%s%x1f%b%x1e", range);
  return raw
    .split("\x1e")
    .map((record) => record.replace(/^\n/, ""))
    .filter((record) => record.trim() !== "")
    .map((record) => {
      const [hash = "", subject = "", body = ""] = record.split("\x1f");
      return { hash, subject, body };
    });
}

function main(argv: string[]): number {
  const [command, tag, from] = argv;
  if ((command !== "check" && command !== "notes") || !tag) {
    console.error("usage: release.mts check <tag> | release.mts notes <tag> [<from>]");
    return 2;
  }
  if (command === "check") {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..");
    const problems = checkTag(
      tag,
      (file) => (JSON.parse(readFileSync(join(root, file), "utf8")) as { version?: string }).version,
    );
    if (problems.length > 0) {
      for (const problem of problems) console.error(`::error::${problem}`);
      console.error(`Refusing to release ${tag}. Bump "version" in ${VERSIONED_FILES.join(", ")} and tag that commit.`);
      return 1;
    }
    console.log(`${tag} matches the version in ${VERSIONED_FILES.length} package.json files.`);
    return 0;
  }
  if (!parseTag(tag)) {
    console.error(`"${tag}" is not a release tag.`);
    return 1;
  }
  const previous =
    from ??
    previousTag(tag, git("tag", "--list", "v*.*.*").split("\n").filter(Boolean), (older) => {
      try {
        git("merge-base", "--is-ancestor", older, tag);
        return true;
      } catch {
        return false;
      }
    });
  process.stdout.write(
    renderNotes(commitsBetween(previous, tag), { tag, previous, repository: process.env["GITHUB_REPOSITORY"] }),
  );
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2));
}
