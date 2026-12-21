import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { harness } from "./helpers.js";

describe("HTTP API reference (docs/API.md)", () => {
  it("documents every concrete route registered on app.routes", () => {
    const h = harness();
    const doc = readFileSync(join(import.meta.dirname, "../../../docs/API.md"), "utf-8");

    const routes = [
      ...new Set(
        h.app.routes
          .filter((r) => r.method !== "ALL" && !r.path.includes("*"))
          .map((r) => `${r.method} ${r.path}`),
      ),
    ];

    expect(routes.length).toBeGreaterThan(0);
    const missing = routes.filter((route) => !doc.includes(`\`${route}\``));
    expect(missing, "routes registered on app.routes but missing from docs/API.md").toEqual([]);
  });
});
