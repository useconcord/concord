import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  VERSIONED_FILES,
  checkTag,
  compareVersions,
  parseCommit,
  parseTag,
  previousTag,
  renderNotes,
  versionOf,
} from "./release.mts";

const here = dirname(fileURLToPath(import.meta.url));
const v = (tag: string) => {
  const parsed = parseTag(tag);
  assert.ok(parsed, `${tag} should parse`);
  return parsed;
};

describe("parseTag", () => {
  it("reads a release and a pre-release", () => {
    assert.deepEqual(parseTag("v1.2.3"), { major: 1, minor: 2, patch: 3, pre: [] });
    assert.deepEqual(parseTag("v0.10.0-rc.1"), { major: 0, minor: 10, patch: 0, pre: ["rc", "1"] });
  });

  it("refuses anything that is not a full semver tag", () => {
    for (const tag of [
      "1.2.3",
      "v1.2",
      "v1.2.3.4",
      "v01.2.3",
      "v1.2.3+build",
      "v1.2.3-",
      "v1.2.3-01",
      "vx.y.z",
      "v1.2.3 ",
      "",
    ]) {
      assert.equal(parseTag(tag), undefined, tag);
    }
  });
});

describe("compareVersions", () => {
  const order = [
    "v0.9.9",
    "v1.0.0-alpha",
    "v1.0.0-alpha.1",
    "v1.0.0-alpha.beta",
    "v1.0.0-beta",
    "v1.0.0-beta.2",
    "v1.0.0-beta.11",
    "v1.0.0-rc.1",
    "v1.0.0",
    "v1.0.1",
    "v1.9.0",
    "v1.10.0",
    "v2.0.0",
  ];

  it("follows semver precedence", () => {
    for (let i = 0; i < order.length - 1; i++) {
      assert.equal(compareVersions(v(order[i]!), v(order[i + 1]!)), -1, `${order[i]} < ${order[i + 1]}`);
      assert.equal(compareVersions(v(order[i + 1]!), v(order[i]!)), 1, `${order[i + 1]} > ${order[i]}`);
    }
    assert.equal(compareVersions(v("v1.2.3"), v("v1.2.3")), 0);
  });
});

describe("checkTag", () => {
  const all = (version: string | undefined) => () => version;

  it("passes when every file carries the tag's version", () => {
    assert.deepEqual(checkTag("v1.4.0", all("1.4.0")), []);
    assert.deepEqual(checkTag("v1.4.0-rc.1", all("1.4.0-rc.1")), []);
  });

  it("names each file that disagrees", () => {
    const problems = checkTag("v1.4.0", (file) => (file === "services/api/package.json" ? "1.3.0" : "1.4.0"));
    assert.equal(problems.length, 1);
    assert.match(problems[0]!, /services\/api\/package\.json says "1\.3\.0"; the tag v1\.4\.0 needs "1\.4\.0"/);
  });

  it("treats a missing version as a mismatch", () => {
    const problems = checkTag("v1.4.0", (file) => (file === "package.json" ? undefined : "1.4.0"));
    assert.equal(problems.length, 1);
    assert.match(problems[0]!, /^package\.json has no "version"/);
  });

  it("reports every file when none match", () => {
    assert.equal(checkTag("v2.0.0", all("1.0.0")).length, VERSIONED_FILES.length);
  });

  it("does not accept a pre-release tag for a release version, or the other way round", () => {
    assert.equal(checkTag("v1.4.0-rc.1", all("1.4.0")).length, VERSIONED_FILES.length);
    assert.equal(checkTag("v1.4.0", all("1.4.0-rc.1")).length, VERSIONED_FILES.length);
  });

  it("reports an unreadable file instead of throwing", () => {
    const problems = checkTag("v1.4.0", (file) => {
      if (file === "apps/web/package.json") throw new Error("ENOENT");
      return "1.4.0";
    });
    assert.deepEqual(problems, ["apps/web/package.json could not be read: ENOENT"]);
  });

  it("refuses a tag that is not a version at all", () => {
    assert.equal(checkTag("v1.4", all("1.4")).length, 1);
    assert.match(checkTag("latest", all("1.4.0"))[0]!, /is not a release tag/);
  });

  it("strips only the leading v", () => {
    assert.equal(versionOf("v1.2.3-rc.1"), "1.2.3-rc.1");
  });
});

describe("parseCommit", () => {
  const commit = (subject: string, body = "") => ({ hash: "abc", subject, body });

  it("reads type, scope and text", () => {
    assert.deepEqual(parseCommit(commit("feat(api): archive an asset (#1397)")), {
      type: "feat",
      scope: "api",
      text: "archive an asset (#1397)",
      breaking: undefined,
    });
    assert.equal(parseCommit(commit("fix: stop the crash")).scope, undefined);
    assert.equal(parseCommit(commit("Fix(Web): shout")).type, "fix");
  });

  it("calls a ! commit breaking, using its subject as the note", () => {
    const entry = parseCommit(commit("feat(api)!: drop the v1 routes"));
    assert.equal(entry.type, "feat");
    assert.equal(entry.breaking, "drop the v1 routes");
  });

  it("takes the note from a BREAKING CHANGE footer", () => {
    const entry = parseCommit(
      commit(
        "refactor(core): rename replay",
        "Moves things.\n\nBREAKING CHANGE: replay() is now\nreplayEvents().\n\nRefs: x",
      ),
    );
    assert.equal(entry.breaking, "replay() is now replayEvents().");
    assert.equal(parseCommit(commit("fix: x", "BREAKING-CHANGE: y")).breaking, "y");
  });

  it("leaves other commits non-breaking", () => {
    assert.equal(parseCommit(commit("feat: add", "mentions BREAKING in passing")).breaking, undefined);
  });

  it("does not take a sentence with a colon for a Conventional Commit", () => {
    assert.equal(parseCommit(commit("Merge branch 'x': done")).type, "other");
    assert.equal(parseCommit(commit("Update README")).type, "other");
    assert.equal(parseCommit(commit("feat:no space")).type, "other");
    assert.equal(parseCommit(commit("feat(): empty scope")).type, "other");
  });
});

describe("renderNotes", () => {
  const c = (subject: string, body = "") => ({ hash: "abc", subject, body });
  const commits = [
    c("docs: describe releases"),
    c("fix(web): keep the tab bar on one line"),
    c("feat(api): archive an asset (#1397)"),
    c("chore: tidy"),
    c("test(web): cover Settings"),
    c("ci: add a workflow"),
    c("feat(core)!: change the replay signature"),
    c("perf(api): index the event table"),
    c("Update README"),
    c("refactor(api): split the router"),
  ];

  it("groups by type in a fixed order and leaves empty sections out", () => {
    const text = renderNotes(commits, { tag: "v1.0.0" });
    const headings = text.split("\n").filter((l) => l.startsWith("### "));
    assert.deepEqual(headings, [
      "### Breaking changes",
      "### Features",
      "### Fixes",
      "### Performance",
      "### Refactoring",
      "### Documentation",
      "### Tests",
      "### Build and CI",
      "### Other changes",
    ]);
    assert.ok(!renderNotes([c("fix: one")], { tag: "v1.0.0" }).includes("### Features"));
  });

  it("puts each commit under its own section, with its scope in bold", () => {
    const text = renderNotes(commits, { tag: "v1.0.0" });
    assert.match(
      text,
      /### Features\n\n- \*\*api:\*\* archive an asset \(#1397\)\n- \*\*core:\*\* change the replay signature\n/,
    );
    assert.match(text, /### Fixes\n\n- \*\*web:\*\* keep the tab bar on one line\n/);
    assert.match(text, /### Other changes\n\n- tidy\n- Update README\n/);
  });

  it("lists breaking changes first, with their note", () => {
    const text = renderNotes(commits, { tag: "v1.0.0" });
    assert.ok(text.startsWith("### Breaking changes\n\n- **core:** change the replay signature\n"));
  });

  it("links the full changelog only when it knows the repository and the previous tag", () => {
    assert.match(
      renderNotes([c("fix: a")], { tag: "v1.1.0", previous: "v1.0.0", repository: "useconcord/concord" }),
      /\*\*Full changelog:\*\* https:\/\/github\.com\/useconcord\/concord\/compare\/v1\.0\.0\.\.\.v1\.1\.0\n$/,
    );
    assert.ok(
      !renderNotes([c("fix: a")], { tag: "v1.1.0", repository: "useconcord/concord" }).includes("Full changelog"),
    );
    assert.ok(!renderNotes([c("fix: a")], { tag: "v1.1.0", previous: "v1.0.0" }).includes("Full changelog"));
  });

  it("says so when nothing changed", () => {
    assert.equal(renderNotes([], { tag: "v1.0.1" }), "No changes since the previous release.\n");
  });

  it("ends with exactly one newline", () => {
    assert.ok(/[^\n]\n$/.test(renderNotes(commits, { tag: "v1.0.0" })));
  });
});

describe("previousTag", () => {
  const all = () => true;
  const tags = ["v0.9.0", "v1.0.0-rc.1", "v1.0.0", "v1.1.0-rc.1", "v1.1.0", "v1.2.0", "latest", "v1.10.0"];

  it("is the newest earlier stable release for a stable tag, skipping candidates", () => {
    assert.equal(previousTag("v1.2.0", tags, all), "v1.1.0");
    assert.equal(previousTag("v1.1.0", tags, all), "v1.0.0");
    assert.equal(previousTag("v1.10.0", tags, all), "v1.2.0");
  });

  it("is the newest earlier tag of any kind for a pre-release", () => {
    assert.equal(previousTag("v1.1.0-rc.1", tags, all), "v1.0.0");
    assert.equal(previousTag("v1.0.0", [...tags, "v1.0.0-rc.2"], all), "v0.9.0");
    assert.equal(previousTag("v1.1.0-rc.2", [...tags, "v1.1.0-rc.2"], all), "v1.1.0-rc.1");
  });

  it("ignores later tags, itself and tags that are not in its history", () => {
    assert.equal(
      previousTag("v1.1.0", tags, (name) => name !== "v1.0.0"),
      "v0.9.0",
    );
    assert.equal(previousTag("v0.9.0", tags, all), undefined);
    assert.equal(previousTag("v1.0.0", ["v1.0.0"], all), undefined);
  });

  it("is undefined for a tag that is not a version", () => {
    assert.equal(previousTag("latest", tags, all), undefined);
  });
});

describe("the notes command, on a real repository", () => {
  const run = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@example.com",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@example.com",
      },
    });
  const commit = (cwd: string, message: string) => run(cwd, "commit", "--allow-empty", "-q", "-m", message);
  const notes = (cwd: string, ...args: string[]) =>
    execFileSync("node", [join(here, "release.mts"), "notes", ...args], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, GITHUB_REPOSITORY: "acme/widgets" },
    });

  it("covers the commits since the previous stable tag, annotated or not, and nothing before", () => {
    const dir = mkdtempSync(join(tmpdir(), "release-notes-"));
    try {
      run(dir, "init", "-q", "-b", "main");
      run(dir, "config", "commit.gpgsign", "false");
      commit(dir, "feat: before everything");
      run(dir, "tag", "-a", "v1.0.0", "-m", "v1.0.0");
      commit(dir, "feat(api): first thing (#1)");
      commit(dir, "fix(web): second thing (#2)");
      run(dir, "tag", "v1.1.0-rc.1");
      commit(dir, "feat(core)!: third thing\n\nBREAKING CHANGE: the old call is gone");
      run(dir, "checkout", "-q", "-b", "side", "main~1");
      commit(dir, "fix: on another branch");
      run(dir, "checkout", "-q", "main");
      run(dir, "checkout", "-q", "-b", "feature");
      commit(dir, "fix(api): merged work (#4)");
      run(dir, "checkout", "-q", "main");
      run(dir, "merge", "--no-ff", "-q", "feature", "-m", "Merge branch 'feature'");
      run(dir, "tag", "-a", "v1.1.0", "-m", "v1.1.0");

      const text = notes(dir, "v1.1.0");
      assert.match(text, /### Breaking changes\n\n- \*\*core:\*\* the old call is gone\n/);
      assert.match(text, /- \*\*api:\*\* first thing \(#1\)/);
      assert.match(text, /- \*\*web:\*\* second thing \(#2\)/);
      assert.ok(!text.includes("before everything"));
      assert.ok(!text.includes("another branch"));
      // The work that came in through a merge is listed; the merge commit itself is not.
      assert.match(text, /- \*\*api:\*\* merged work \(#4\)/);
      assert.ok(!text.includes("Merge branch"));
      assert.ok(text.endsWith("**Full changelog:** https://github.com/acme/widgets/compare/v1.0.0...v1.1.0\n"));

      const first = notes(dir, "v1.0.0");
      assert.match(first, /before everything/);
      assert.ok(!first.includes("Full changelog"));

      assert.ok(notes(dir, "v1.1.0", "v1.1.0-rc.1").includes("third thing"));
      assert.ok(!notes(dir, "v1.1.0", "v1.1.0-rc.1").includes("first thing"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
