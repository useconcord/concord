import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { harness } from "./helpers.js";

/**
 * docs/openapi.yaml describes every route the service answers. These checks fail when a route is
 * added or removed without the document following, or when an operation's `Source:` line no
 * longer points at its route. The file is read line by line: the repository has no YAML parser,
 * and the layout these checks rely on (paths at two spaces, methods at four) is fixed.
 */

const root = new URL("../../../", import.meta.url);
const spec = readFileSync(new URL("docs/openapi.yaml", root), "utf8");
const METHODS = ["get", "post", "put", "patch", "delete"];

interface Documented {
  method: string;
  path: string;
  source?: { file: string; line: number };
}

function documented(): Documented[] {
  const out: Documented[] = [];
  let inPaths = false;
  let path = "";
  for (const line of spec.split("\n")) {
    if (/^\S/.test(line)) inPaths = line === "paths:";
    if (!inPaths) continue;
    const p = /^ {2}(\/\S*):$/.exec(line);
    if (p) path = p[1]!;
    const m = /^ {4}([a-z]+):$/.exec(line);
    if (m && METHODS.includes(m[1]!)) out.push({ method: m[1]!, path });
    const s = /Source: `(services\/api\/src\/[\w-]+\.ts):(\d+)`/.exec(line);
    const last = out.at(-1);
    if (s && last && !last.source) last.source = { file: s[1]!, line: Number(s[2]) };
  }
  return out;
}

/** What the service answers: Hono's route table, without middleware and the catch-all. */
function served(): string[] {
  return harness()
    .app.routes.filter((r) => METHODS.includes(r.method.toLowerCase()))
    .map((r) => `${r.method.toLowerCase()} ${r.path.replace(/:(\w+)/g, "{$1}")}`);
}

describe("docs/openapi.yaml", () => {
  const ops = documented();

  it("describes exactly the routes the service answers", () => {
    const inSpec = ops.map((o) => `${o.method} ${o.path}`).sort();
    expect(inSpec.length).toBeGreaterThan(60);
    expect(new Set(inSpec).size).toBe(inSpec.length);
    expect(inSpec).toEqual([...new Set(served())].sort());
  });

  it("points each operation at the line that defines its route", () => {
    for (const op of ops) {
      expect(op.source, `${op.method} ${op.path} has no Source line`).toBeDefined();
      const { file, line } = op.source!;
      const text = readFileSync(new URL(file, root), "utf8").split("\n")[line - 1] ?? "";
      // Routes are written relative to where their router is mounted.
      const mount = file.endsWith("auth-api.ts") ? "/api/auth" : text.includes("app.") ? "" : "/api";
      const local = op.path.slice(mount.length).replace(/\{(\w+)\}/g, ":$1");
      expect(text, `${op.method} ${op.path} -> ${file}:${line}`).toContain(`.${op.method}("${local}"`);
    }
  });

  it("holds no real Stellar account or contract addresses", () => {
    expect(spec).not.toMatch(/\b[GC][A-Z2-7]{55}\b/);
  });
});
