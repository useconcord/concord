import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { serve } from "@hono/node-server";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { Hono } from "hono";
import type { AssetDescription } from "../src/chain.js";
import { e2eChainControl } from "./e2e-control.js";
import { at, harness, u } from "./helpers.js";

/**
 * The service the Playwright smoke test drives. It is the real API over in-memory databases and
 * FakeChain, plus the built dashboard, so the browser talks to one origin and nothing leaves the
 * machine. Fixtures are exposed under /__e2e__/ for the test to read, and /__e2e__/chain/* lets a
 * spec push chain events while the page is open (see e2e-control.ts); no user-facing route knows it.
 *
 * E2E_LOAD_HOLDERS=100000 adds what scripts/load/dashboard.js needs: an asset with that many holders,
 * a register to match, and one trusted proxy hop so each simulated person has an address of their own
 * and the real rate limits stay on. See docs/performance.md.
 */
const PORT = Number(process.env.E2E_PORT ?? 4402);
const LOAD_HOLDERS = Number(process.env.E2E_LOAD_HOLDERS ?? 0);
if (!Number.isInteger(LOAD_HOLDERS) || LOAD_HOLDERS < 0) throw new Error("E2E_LOAD_HOLDERS must be a whole number");
const publicUrl = `http://127.0.0.1:${PORT}`;
const webDir = resolve(import.meta.dirname, "../../../apps/web/dist");

// Deterministic so the fixture response and the seeded chain agree across runs.
const contractId = StrKey.encodeContract(Buffer.alloc(32, 7));
const holder = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 1)).publicKey();

const { app: api, chain } = harness({
  publicUrl,
  signup: "open",
  ephemeral: false,
  networks: ["testnet"],
  defaultNetwork: "testnet",
  maxAssetsPerOrg: 10,
  trustProxyHops: LOAD_HOLDERS ? 1 : 0,
});

// FakeChain has no metadata source; say what the RPC would say for this SEP-41 token.
Object.assign(chain, {
  describe: async (): Promise<AssetDescription> => ({ decimals: 7, name: "E2E Fund" }),
});

// One holder with 100 units. The register uploaded by the test says 90, so exactly that position
// disagrees; the supply is off by the same amount and shows as a second, whole-asset break.
chain.latest = 100;
chain.push(contractId, "mint", 30, { to: holder, amount: 100n * 10_000_000n });

// The golden-path asset. A classic asset, so Concord takes opening balances (a baseline) instead of
// replaying events. Two holders have units on chain. The register file in apps/web/e2e/fixtures
// names them, and also a third holder who has nothing on chain, so reconciling it gives a
// quantity mismatch for the second holder and a "not on chain" break for the third. The seeds and
// so the addresses are fixed; the spec checks the file still names exactly these.
const seededKey = (seed: number) => Keypair.fromRawEd25519Seed(Buffer.alloc(32, seed)).publicKey();
const bondIssuer = seededKey(9);
const bondHolders = { amara: seededKey(2), tunde: seededKey(3), ngozi: seededKey(4) };
const bondAsset = `BOND:${bondIssuer}`;
chain.baselineResult = {
  ledger: 90,
  openings: new Map([
    [bondHolders.amara, { amount: u(100), asOfLedger: 90 }],
    [bondHolders.tunde, { amount: u(60), asOfLedger: 90 }],
  ]),
};

// A contract token with no history, left to the chain-control spec: it pushes events here while
// the page is open, so the other specs never see them.
const liveContractId = StrKey.encodeContract(Buffer.alloc(32, 8));
const liveHolder = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 5)).publicKey();

const registerCsv = `holder_id,holder_name,account,units,status\nH-E2E,E2E Holder,${holder},90,active\n`;

/** What the load test uploads and watches. Built only when asked for, so the smoke test starts as fast as before. */
function loadFixtures(holders: number) {
  const units = 10;
  const account = (n: number) => {
    const raw = Buffer.alloc(32, 5);
    raw.writeUInt32BE(n);
    return StrKey.encodeEd25519PublicKey(raw);
  };
  const accounts = Array.from({ length: holders }, (_, n) => account(n));
  const openings = (count: number) =>
    new Map(accounts.slice(0, count).map((a) => [a, { amount: u(units), asOfLedger: 90 }]));
  const large = { ledger: 90, openings: openings(holders) };
  const small = { ledger: 90, openings: openings(1_000) };
  const bond = chain.baselineResult!;
  Object.assign(chain, {
    baseline: async (code: string) => (code === "LARGE" ? large : code === "SMALL" ? small : bond),
  });
  return {
    summary: { rows: holders, largeAsset: `LARGE:${bondIssuer}`, smallAsset: `SMALL:${bondIssuer}`, asOf: at(chain.latest) },
    /** One row in a hundred disagrees with the chain. `n` changes the first, so no two files are alike. */
    register: (n: number) =>
      "holder_id,account,units,status\n" +
      accounts
        .map((a, i) => `H${i},${a},${i === 0 ? units + n : i % 100 === 0 ? units - 1 : units},active\n`)
        .join(""),
  };
}
const load = LOAD_HOLDERS ? loadFixtures(LOAD_HOLDERS) : undefined;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const app = new Hono();
app.route("/", api);

app.get("/__e2e__/fixtures", (c) => {
  c.header("cache-control", "no-store");
  return c.json({
    contractId,
    holder,
    registerCsv,
    bond: { asset: bondAsset, holders: bondHolders },
    live: { contractId: liveContractId, holder: liveHolder },
  });
});

app.get("/__e2e__/load", (c) => (load ? c.json(load.summary) : c.notFound()));
app.get("/__e2e__/load/register", (c) => (load ? c.text(load.register(Number(c.req.query("n") ?? 1))) : c.notFound()));
app.route("/__e2e__", e2eChainControl(chain));

// The dashboard, exactly as the production server serves it: a file when it exists, otherwise the
// app shell so hash routes load. Vite assets are content hashed and safe to cache.
app.get("*", (c) => {
  if (!existsSync(webDir)) {
    return c.text("Build the dashboard first: pnpm --filter @concord/web build", 500);
  }
  let requested: string;
  try {
    requested = decodeURIComponent(c.req.path);
  } catch {
    return c.text("Bad request", 400);
  }
  const path = normalize(join(webDir, requested));
  const inside = path === webDir || path.startsWith(webDir + sep);
  const found = inside && existsSync(path) && statSync(path).isFile();
  if (!found && requested.startsWith("/assets/")) return c.text("Not found", 404);
  const file = found ? path : join(webDir, "index.html");
  return c.body(new Uint8Array(readFileSync(file)), 200, {
    "content-type": MIME[extname(file)] ?? "application/octet-stream",
    "cache-control": found && requested.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
  });
});

const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: PORT }, () => {
  console.log(`concord e2e · ${publicUrl} · fixture ${contractId}`);
});

const stop = () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5_000).unref();
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
