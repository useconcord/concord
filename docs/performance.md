# Performance baseline

Two measurements: benchmarks of the accounting code on its own, and an [HTTP load test](#http-load-test) of the
whole service. For memory, disk and RPC volume see [`capacity.md`](./capacity.md).

Benchmarks for the in-memory paths in `packages/core`, run with:

```
pnpm bench
```

The data is generated from a fixed seed (100,000 events, 10,000 holders), so runs are comparable. Numbers vary by machine and the run-to-run error is up to about 13%; treat them as a baseline for spotting regressions, not as a guarantee.

## Environment

- Machine: Intel Core i5-6300U, 4 threads, a laptop
- Node: 24.18.0, Vitest 5.0.3
- Date recorded: 2026-10-18
- Settings: 1 warmup iteration, 10 iterations per benchmark

## Results

| Benchmark | mean (ms) | p99 (ms) | ops/sec |
| --- | --- | --- | --- |
| `replay`, events already in id order | 210.61 | 229.67 | 4.76 |
| `replay`, events in random order | 687.12 | 759.59 | 1.46 |
| `reconcilePositions`, register matches chain | 46.83 | 79.01 | 22.74 |
| `reconcilePositions`, 1% of holders mismatched | 42.07 | 81.67 | 24.74 |

## Notes

- `replay` copies and re-sorts the full event array on every call (`sortEvents`), so its cost grows with event count even when the input is already ordered.
- `reconcilePositions` sorts all addresses once and builds one line per address.
- The CI `bench` job is advisory (`continue-on-error`) and does not fail the build.

## HTTP load test

[`scripts/load/dashboard.js`](../scripts/load/dashboard.js) is a [k6](https://k6.io) script. It signs up 20 people, each
with a workspace and a 1,000-holder asset of their own, and polls `GET /api/overview` for each every 4 to 30 seconds, as
an open dashboard tab does. After a minute, one more person uploads 100,000-row registers (7.4 MB each) one after
another for two minutes, against an asset with 100,000 holders. One row in a hundred disagrees with the chain.

### Running it

[Install k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) (these results used 2.4.0). Start the test server in
load mode, from `services/api`:

```sh
E2E_LOAD_HOLDERS=100000 pnpm exec tsx test/e2e-server.ts
```

In PowerShell, run `$env:E2E_LOAD_HOLDERS = 100000` first and then the rest of the line. When it prints `concord e2e`,
run this from the repository root in another terminal. It takes about four minutes.

```sh
k6 run scripts/load/dashboard.js
```

It prints the median, p95 and maximum for each request, and exits with an error if any request was refused. It does not
judge the times, which depend on the machine. Change the load with `-e NAME=value`:

| Setting | Default | Meaning |
| --- | --- | --- |
| `USERS` | 20 | Dashboards polling |
| `QUIET_SECONDS` | 60 | Polling alone, before the first upload |
| `IMPORT_SECONDS` | 120 | Polling while registers are uploaded; at most 20 uploads, the server's rate limit |
| `POLL_MIN_SECONDS`, `POLL_MAX_SECONDS` | 4, 30 | Range of the wait between polls |
| `BASE_URL` | `http://127.0.0.1:4402` | The test server; set `E2E_PORT` on the server to move it |

`E2E_LOAD_HOLDERS` sets the number of rows. Restart the server between runs: it keeps every workspace in memory.

### Results

Intel Core i5-6300U, 4 threads, 8 GB, Windows 10, Node 24.19.0, 2026-12-21. Two runs, with k6 and other programs on the
same machine, so the ranges matter more than the exact figures. No request failed.

| Request | Run | count | median (ms) | p95 (ms) | max (ms) |
| --- | --- | --- | --- | --- | --- |
| `GET /api/overview`, no import running | 1 | 82 | 3 | 10 | 46 |
| | 2 | 79 | 2 | 5 | 9 |
| `GET /api/overview`, imports running | 1 | 103 | 584 | 14,980 | 20,420 |
| | 2 | 117 | 3,548 | 10,759 | 18,138 |
| `POST /api/assets/:id/registers` | 1 | 9 | 13,211 | 19,704 | 20,946 |
| | 2 | 12 | 9,391 | 15,432 | 18,133 |

### Findings

- **Polling is cheap.** Twenty dashboards are answered in a few milliseconds when nothing else is happening.
- **A large import holds up everyone.** While one is processed, overview requests from *other* workspaces wait for it,
  with a p95 of 11 to 15 seconds. The register is parsed, stored and reconciled in the one Node process, largely in
  synchronous code, so requests queue behind it.
- **A 100,000-row import works, but takes 7 to 21 seconds** here, reconciliation included. The slowest overview took
  20 seconds; the dashboard gives up on a read after 30, so a slower machine or a larger file could show people errors.
- Uploads here follow each other without a pause, which is harsher than normal use. A single import causes the same
  wait, once.

### What it does not measure

- **Disk.** Databases are in memory, so real imports also pay for SQLite writes.
- **The network and the ledger.** `FakeChain` answers at once, and k6 runs on the same machine.
- **Sign-up cost.** Password hashing uses a cheap test setting. Sign-ups happen before timing starts.
