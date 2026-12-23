import { EVENT_KINDS, isEventKind } from "@concord/core";
import { Hono } from "hono";
import type { FakeChain } from "./helpers.js";

/**
 * Test-only control routes for the Playwright server: let a spec script the FakeChain while the
 * browser is on the page, so it can see the dashboard react to chain activity. This file lives in
 * test/, which `tsconfig.json` (the production build) never compiles, and nothing under src/
 * imports it; `e2e-control.test.ts` checks both.
 */
export function e2eChainControl(chain: FakeChain): Hono {
  const control = new Hono();

  control.get("/chain", (c) => {
    c.header("cache-control", "no-store");
    return c.json({ latest: chain.latest, oldest: chain.oldest, events: chain.events.length });
  });

  // Push one event. `ledger` defaults to the next ledger; the chain head moves up to it so the
  // indexer can see the event on its next pass.
  control.post("/chain/events", async (c) => {
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "Send a JSON body" }, 400);
    }
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      return c.json({ error: "Send a JSON object" }, 400);
    }
    const { assetId, kind, from, to } = body;
    const ledger = body.ledger ?? chain.latest + 1;
    if (typeof assetId !== "string" || assetId === "") return c.json({ error: "assetId is required" }, 400);
    if (typeof kind !== "string" || !isEventKind(kind)) {
      return c.json({ error: `kind must be one of ${EVENT_KINDS.join(", ")}` }, 400);
    }
    if (typeof ledger !== "number" || !Number.isInteger(ledger) || ledger < chain.oldest) {
      return c.json({ error: `ledger must be an integer of at least ${chain.oldest}` }, 400);
    }
    if (typeof body.amount !== "string" || !/^\d+$/.test(body.amount)) {
      return c.json({ error: 'amount must be a string of base units, such as "1000000000"' }, 400);
    }
    if (from !== undefined && typeof from !== "string") return c.json({ error: "from must be a string" }, 400);
    if (to !== undefined && typeof to !== "string") return c.json({ error: "to must be a string" }, 400);

    const event = chain.push(assetId, kind, ledger, {
      amount: BigInt(body.amount),
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
    });
    chain.latest = Math.max(chain.latest, ledger);
    return c.json({ id: event.id, ledger: event.ledger, latest: chain.latest }, 201);
  });

  // Close empty ledgers, as when time passes with no activity for the asset.
  control.post("/chain/advance", async (c) => {
    let body: { ledgers?: unknown };
    try {
      body = (await c.req.json()) as { ledgers?: unknown };
    } catch {
      return c.json({ error: "Send a JSON body" }, 400);
    }
    const ledgers = body?.ledgers;
    if (typeof ledgers !== "number" || !Number.isInteger(ledgers) || ledgers < 1) {
      return c.json({ error: "ledgers must be a positive integer" }, 400);
    }
    chain.advance(ledgers);
    return c.json({ latest: chain.latest });
  });

  return control;
}
