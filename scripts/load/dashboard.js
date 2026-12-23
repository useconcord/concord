/**
 * HTTP load test: open dashboards polling `/api/overview` while someone else uploads a large
 * register. It drives `services/api/test/e2e-server.ts` in load mode, never a real deployment.
 * How to run it, and what it found: docs/performance.md.
 *
 * k6 runs this file, not Node, so the imports are k6's own.
 */
import { check, fail, sleep } from "k6";
import exec from "k6/execution";
import http from "k6/http";
import { Trend } from "k6/metrics";

const number = (name, fallback) => {
  const value = Number(__ENV[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive whole number`);
  return value;
};

const BASE = __ENV.BASE_URL ?? "http://127.0.0.1:4402";
/** Accounts, each in a workspace of its own with one open dashboard tab. */
const USERS = number("USERS", 20);
/** Seconds of polling alone before the first upload, to compare with. */
const QUIET = number("QUIET_SECONDS", 60);
/** Seconds of polling while one person uploads, each upload starting when the last is answered. */
const IMPORTING = number("IMPORT_SECONDS", 120);
/** One person may reconcile 20 times in 10 minutes, so the uploads stop there. */
const MAX_IMPORTS = 20;
/** The dashboard polls every 30 s, or every 4 s while an asset is first indexed. */
const POLL_MIN = number("POLL_MIN_SECONDS", 4);
const POLL_MAX = number("POLL_MAX_SECONDS", 30);
if (POLL_MAX < POLL_MIN) throw new Error("POLL_MAX_SECONDS must not be below POLL_MIN_SECONDS");

const quiet = new Trend("overview_quiet", true);
const busy = new Trend("overview_during_imports", true);
const imports = new Trend("register_import", true);

export const options = {
  setupTimeout: "10m",
  scenarios: {
    dashboards: {
      executor: "constant-vus",
      exec: "poll",
      vus: USERS,
      duration: `${QUIET + IMPORTING}s`,
      gracefulStop: "60s",
    },
    uploads: {
      executor: "shared-iterations",
      exec: "upload",
      vus: 1,
      iterations: MAX_IMPORTS,
      startTime: `${QUIET}s`,
      maxDuration: `${IMPORTING}s`,
      // Let the last upload finish, so a slow one is counted and not cut off.
      gracefulStop: "300s",
    },
  },
  // Times depend on the machine, so they are reported and not judged. A refused request is a failure.
  thresholds: { checks: ["rate==1"] },
  summaryTrendStats: ["count", "med", "p(95)", "max"],
};

const post = (path, body, params = {}) =>
  http.post(`${BASE}${path}`, JSON.stringify(body), {
    ...params,
    // The server accepts a write only from its own origin.
    headers: { "content-type": "application/json", origin: BASE, ...params.headers },
  });

/** Signs up one person, watches `asset` in their new workspace and waits until it is indexed. */
function join(n, asset) {
  // Every person needs a cookie jar of their own: signing up with a session cookie ends that session.
  const jar = new http.CookieJar();
  const signup = post(
    "/api/auth/signup",
    { email: `load-${n}-${Date.now()}@example.com`, name: `Load ${n}`, password: "correct horse battery", orgName: `Load ${n}` },
    // One address each, as real visitors have; sign-ups are limited per address.
    { jar, headers: { "x-forwarded-for": `10.0.${Math.floor(n / 250)}.${(n % 250) + 1}` } },
  );
  if (signup.status !== 201) fail(`sign-up ${n}: ${signup.status} ${signup.body}`);
  const session = signup.cookies.concord_session[0].value;

  const watched = post("/api/assets", { network: "testnet", asset }, { jar });
  if (watched.status !== 201) fail(`watch ${n}: ${watched.status} ${watched.body}`);
  const { id } = watched.json();
  for (let i = 0; i < 240; i++) {
    const state = http.get(`${BASE}/api/assets/${encodeURIComponent(id)}`, { jar }).json();
    if (state.syncError) fail(`indexing ${n}: ${state.syncError}`);
    if (state.state === "ready") return { session, assetId: id };
    sleep(0.5);
  }
  return fail(`indexing ${n}: not ready after two minutes`);
}

export function setup() {
  const res = http.get(`${BASE}/__e2e__/load`);
  if (res.status !== 200) fail("The server is not in load mode. Start it with E2E_LOAD_HOLDERS set; see docs/performance.md.");
  const load = res.json();
  const people = [];
  for (let n = 0; n < USERS; n++) people.push(join(n, load.smallAsset));
  return { load, people, uploader: join(USERS, load.largeAsset), startedAt: Date.now() };
}

const as = (person) => ({ cookies: { concord_session: { value: person.session, replace: true } } });

export function poll({ people, startedAt }) {
  // Tabs are not opened in the same instant.
  if (exec.vu.iterationInScenario === 0) sleep(Math.random() * POLL_MIN);
  const sentAt = Date.now();
  const res = http.get(`${BASE}/api/overview`, as(people[(exec.vu.idInTest - 1) % people.length]));
  check(res, { "overview is 200": (r) => r.status === 200 });
  (sentAt - startedAt < QUIET * 1000 ? quiet : busy).add(res.timings.duration);
  sleep(POLL_MIN + Math.random() * (POLL_MAX - POLL_MIN));
}

export function upload({ load, uploader }) {
  // A different file each time: the server recognises an identical one and skips the work.
  const n = exec.scenario.iterationInTest + 1;
  const csv = http.get(`${BASE}/__e2e__/load/register?n=${n}`).body;
  const res = post(
    `/api/assets/${encodeURIComponent(uploader.assetId)}/registers`,
    { csv, asOf: load.asOf, source: `load-${n}.csv` },
    { ...as(uploader), responseType: "none", timeout: "300s" },
  );
  check(res, { "import is 201": (r) => r.status === 201 });
  imports.add(res.timings.duration);
  console.log(`import ${n}: ${res.status} in ${Math.round(res.timings.duration)} ms, ${(csv.length / 1e6).toFixed(1)} MB`);
}

export function handleSummary(data) {
  const row = (label, name) => {
    const v = data.metrics[name]?.values;
    if (!v?.count) return `| ${label} | 0 | - | - | - |`;
    return `| ${label} | ${v.count} | ${[v.med, v["p(95)"], v.max].map((ms) => ms.toFixed(0)).join(" | ")} |`;
  };
  const checks = data.metrics.checks?.values;
  return {
    stdout: [
      "",
      `${USERS} dashboards; registers of ${data.setup_data?.load.rows ?? "?"} rows`,
      "",
      "| Request | count | median (ms) | p95 (ms) | max (ms) |",
      "| --- | --- | --- | --- | --- |",
      row("`GET /api/overview`, no import running", "overview_quiet"),
      row("`GET /api/overview`, imports running", "overview_during_imports"),
      row("`POST /api/assets/:id/registers`", "register_import"),
      "",
      `checks: ${checks?.passes ?? 0} passed, ${checks?.fails ?? 0} failed`,
      "",
    ].join("\n"),
  };
}
