import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { e2eChainControl } from "./e2e-control.js";
import { FakeChain } from "./helpers.js";

const ASSET = "CE2ECONTROLASSET";

function setup() {
  const chain = new FakeChain();
  return { chain, app: e2eChainControl(chain) };
}

function post(app: ReturnType<typeof e2eChainControl>, path: string, body: unknown) {
  return app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("e2e chain control", () => {
  it("pushes an event on the next ledger and moves the head to it", async () => {
    const { app, chain } = setup();
    const res = await post(app, "/chain/events", { assetId: ASSET, kind: "mint", to: "GHOLDER", amount: "250000000" });

    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; ledger: number; latest: number };
    expect(body.ledger).toBe(101);
    expect(body.latest).toBe(101);
    expect(chain.latest).toBe(101);
    expect(chain.events).toHaveLength(1);
    expect(chain.events[0]).toMatchObject({
      id: body.id,
      assetId: ASSET,
      kind: "mint",
      to: "GHOLDER",
      amount: 250_000_000n,
    });

    const page = await chain.getEvents(ASSET, { startLedger: 1 }, 10);
    expect(page.events.map((e) => e.id)).toEqual([body.id]);
  });

  it("keeps the head when the event is on an earlier ledger", async () => {
    const { app, chain } = setup();
    const res = await post(app, "/chain/events", {
      assetId: ASSET,
      kind: "transfer",
      from: "GA",
      to: "GB",
      amount: "1",
      ledger: 50,
    });
    expect(res.status).toBe(201);
    expect(chain.latest).toBe(100);
    expect(chain.events[0]).toMatchObject({ ledger: 50, from: "GA", to: "GB" });
  });

  it.each([
    [{ kind: "mint", amount: "1" }, "assetId"],
    [{ assetId: ASSET, kind: "teleport", amount: "1" }, "kind must be one of"],
    [{ assetId: ASSET, kind: "mint", amount: 1 }, "amount"],
    [{ assetId: ASSET, kind: "mint", amount: "-1" }, "amount"],
    [{ assetId: ASSET, kind: "mint", amount: "1.5" }, "amount"],
    [{ assetId: ASSET, kind: "mint", amount: "1", ledger: 0 }, "ledger"],
    [{ assetId: ASSET, kind: "mint", amount: "1", ledger: 1.5 }, "ledger"],
    [{ assetId: ASSET, kind: "mint", amount: "1", to: 7 }, "to"],
    [{ assetId: ASSET, kind: "mint", amount: "1", from: false }, "from"],
    [[1, 2], "JSON object"],
    ["not json", "JSON body"],
  ])("rejects %j", async (body, message) => {
    const { app, chain } = setup();
    const res = await post(app, "/chain/events", body);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain(message);
    expect(chain.events).toHaveLength(0);
    expect(chain.latest).toBe(100);
  });

  it("advances the chain head and reports it", async () => {
    const { app, chain } = setup();
    const res = await post(app, "/chain/advance", { ledgers: 5 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ latest: 105 });

    const state = await app.request("/chain");
    expect(await state.json()).toEqual({ latest: 105, oldest: 1, events: 0 });

    expect((await post(app, "/chain/advance", { ledgers: 0 })).status).toBe(400);
    expect((await post(app, "/chain/advance", "nope")).status).toBe(400);
    expect(chain.latest).toBe(105);
  });
});

describe("the control endpoint stays out of production", () => {
  const root = resolve(import.meta.dirname, "..");

  it("is outside the production build", () => {
    const config = JSON.parse(readFileSync(join(root, "tsconfig.json"), "utf8")) as { include: string[] };
    expect(config.include).toEqual(["src"]);
  });

  it("is not imported or routed from src/", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.isFile() && /\.ts$/.test(entry.name)) {
          const text = readFileSync(path, "utf8");
          if (text.includes("e2e-control") || text.includes("__e2e__")) offenders.push(path);
        }
      }
    };
    walk(join(root, "src"));
    expect(offenders).toEqual([]);
  });
});
