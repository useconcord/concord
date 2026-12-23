import { describe, expect, it } from "vitest";
import { Client, harness } from "./helpers.js";

describe("browser workspace context guard", () => {
  it("rejects state changes lacking x-concord-org for browser requests", async () => {
    const h = harness();
    const client = await new Client(h.app).signUp("browser@example.test", "Browser Inc");
    const missing = await client.call("/api/org", {
      method: "PATCH",
      body: { name: "Should not change" },
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(missing.status).toBe(409);
    expect(await missing.json()).toEqual({
      error: "This browser tab is missing its workspace context. Reload it.",
    });
    const correct = await client.call("/api/org", {
      method: "PATCH",
      body: { name: "Valid change" },
      headers: { "sec-fetch-site": "same-origin", "x-concord-org": client.orgId },
    });
    expect(correct.status).toBe(200);
    const get = await client.call("/api/overview", { headers: { "sec-fetch-site": "same-origin" } });
    expect(get.status).toBe(200);
  });

  it("marks a request for another workspace with a code, and no other conflict", async () => {
    const h = harness();
    const client = await new Client(h.app).signUp("stale@example.test", "Stale Inc");
    const stale = await client.call("/api/overview", { headers: { "x-concord-org": "0123456789abcdef" } });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({
      error: "This tab is showing a different workspace. Reload it.",
      code: "different_workspace",
    });

    const taken = await new Client(h.app).call("/api/auth/signup", {
      body: { email: "stale@example.test", name: "Again", password: "correct horse battery", orgName: "Again" },
    });
    expect(taken.status).toBe(409);
    expect(await taken.json()).not.toHaveProperty("code");
  });

  it("preserves programmatic clients without sec-fetch-site", async () => {
    const h = harness();
    const client = await new Client(h.app).signUp("script@example.test", "Scripts");
    const res = await client.call("/api/org", { method: "PATCH", body: { name: "Automation" } });
    expect(res.status).toBe(200);
  });
});
