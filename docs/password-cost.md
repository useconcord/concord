# Tuning `CONCORD_PASSWORD_COST` for Your Host

Concord hashes passwords with `scrypt` (`services/api/src/security.ts`). The `CONCORD_PASSWORD_COST` environment variable sets the work factors as `N:r:p` (default `32768:8:3`, the OWASP-recommended baseline).

On small or shared-CPU hosts (such as a free-tier container or burstable VM), the default can make sign-in take several seconds. Measure directly on the target host before changing it.

---

## Offline Benchmark One-Liner

Run this command on the target host to measure how long a single hash takes and how much memory it requires (uses only Node's built-in `node:crypto`, no network or dependencies needed):

```bash
node -e 'const { scryptSync, randomBytes } = require("node:crypto"); const [N, r, p] = (process.argv[1] || "32768:8:3").split(":").map(Number); const t0 = performance.now(); scryptSync("benchmark-password", randomBytes(16), 32, { N, r, p, maxmem: 256 * N * r }); console.log(`${N}:${r}:${p} -> ${(performance.now() - t0).toFixed(1)} ms (${(128 * N * r / 1048576).toFixed(0)} MiB)`);' 32768:8:3
```

Pass any candidate `N:r:p` as the trailing argument (for example `16384:8:1` or `65536:8:1`) and run it 3–5 times to see steady-state latency.

---

## Target Latency and Constraints

- **Target sign-in time:** Aim for **250–500 ms** per hash on the production host — slow enough to make offline brute-forcing expensive, fast enough that interactive sign-in feels responsive.
- **Minimum allowed:** `N >= 16384` (must be a power of two), `r >= 8`, `p >= 1` (`16384:8:1`). Concord refuses lower values at startup (`services/api/src/config.ts`).
- **Memory formula:** Each scrypt operation uses **`128 * N * r` bytes** of RAM.
  - Concord enforces a ceiling of **128 MiB** per hash (`128 * N * r <= 128 MiB`).
  - Concord caps concurrent scrypt jobs at **2** (`SLOTS = 2` in `services/api/src/security.ts`), so budget up to **`2 * 128 * N * r`** bytes of peak RAM for password hashing under load.

---

## Reference Table (`N` vs Memory vs Typical Time)

Typical single-hash times vary with CPU clock speed, memory bandwidth, and container CPU throttling; always verify with the one-liner above on your actual host.

| `CONCORD_PASSWORD_COST` (`N:r:p`) | `N` | Memory per hash (`128 * N * r`) | Peak memory (2 slots) | Typical time (modern server / laptop) | Typical time (small / throttled container) |
|---|---|---|---|---|---|
| `16384:8:1` *(minimum)* | `2^14` | 16 MiB | 32 MiB | ~35–70 ms | ~150–400 ms |
| `32768:8:1` | `2^15` | 32 MiB | 64 MiB | ~70–140 ms | ~300–800 ms |
| `32768:8:3` *(default)* | `2^15` | 32 MiB | 64 MiB | ~200–400 ms | ~900–2500 ms |
| `65536:8:1` | `2^16` | 64 MiB | 128 MiB | ~140–280 ms | ~600–1600 ms |
| `131072:8:1` *(max memory)* | `2^17` | 128 MiB | 256 MiB | ~280–550 ms | ~1200–3200 ms |

---

## Existing Passwords Keep Their Cost

Every stored password hash embeds its own parameters in the format `scrypt$N$r$p$salt$key` (`services/api/src/security.ts`).

- Changing `CONCORD_PASSWORD_COST` **only affects newly created passwords and password changes**.
- Existing accounts continue to verify using the `N:r:p` parameters recorded when their hash was created — you do not need to reset user passwords when raising or lowering `CONCORD_PASSWORD_COST`.
