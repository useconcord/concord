# Reverse Proxy and `CONCORD_TRUST_PROXY` Guide

Concord applies per-IP rate limits to authentication routes (`/api/auth/signup`, `/api/auth/signin`, invitations, password resets, and Google OAuth). When Concord runs behind a reverse proxy, `CONCORD_TRUST_PROXY` tells it how many trusted proxy hops sit in front of the Node.js process so it can attribute requests to the real client IP instead of the proxy's loopback address.

---

## Why `CONCORD_TRUST_PROXY` Matters

Concord extracts the client IP in `clientIp(c, trustProxyHops)` (`services/api/src/auth-api.ts`):

```ts
export function clientIp(c: Context, trustProxyHops: number): string {
  if (trustProxyHops > 0) {
    const hops = (c.req.header("x-forwarded-for") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const seen = hops[hops.length - trustProxyHops];
    if (seen) {
      const address = normalizedIp(seen);
      if (address) return address;
    }
  }
  try {
    return normalizedIp(getConnInfo(c).remote.address ?? "") ?? "unknown";
  } catch {
    return "unknown";
  }
}
```

- **Default (`CONCORD_TRUST_PROXY=0`)**: Concord ignores `X-Forwarded-For` and uses the direct TCP peer address (`getConnInfo(c).remote.address`). Behind a reverse proxy, that peer is always the proxy itself (for example `127.0.0.1`), so **every user shares a single rate-limit bucket** and one user's failed logins can lock out everyone.
- **Too high (`CONCORD_TRUST_PROXY` > actual trusted proxies)**: Concord reads further left in `X-Forwarded-For`, into entries supplied by the untrusted client. An attacker can send a forged `X-Forwarded-For` header on each request to bypass per-IP rate limits.
- **Valid range**: Whole number from `0` to `10` (validated in `services/api/src/config.ts`).

---

## How to Count Hops

Count only the reverse proxies **you control or trust** that append (or overwrite) the connecting client's IP in `X-Forwarded-For` on the way to Concord:

| Topology | Trusted Hops | `CONCORD_TRUST_PROXY` |
|---|---|---|
| Direct connection (no proxy, local dev) | 0 | `0` |
| Client → nginx / Caddy / Render → Concord | 1 | `1` |
| Client → Cloudflare / CDN → nginx → Concord | 2 | `2` |

Concord reads `hops[hops.length - trustProxyHops]` (counting from the **right**):

```text
X-Forwarded-For: <spoofed-by-client>, <real-client-ip>
                                       ▲
                 CONCORD_TRUST_PROXY=1 selects this entry
```

If a client sends `X-Forwarded-For: 198.51.100.10` and your single proxy appends the real client IP `203.0.113.42`, Concord receives:

```text
X-Forwarded-For: 198.51.100.10, 203.0.113.42
```

With `CONCORD_TRUST_PROXY=1`, Concord picks `203.0.113.42` and ignores the spoofed entry.

---

## Proxy Examples (1 Hop)

### nginx

Use `CONCORD_TRUST_PROXY=1`. In `deploy/nginx.conf`, setting `X-Forwarded-For` to `$remote_addr` discards any client-supplied header and records only the IP nginx itself saw:

```nginx
server {
    listen 443 ssl;
    server_name concord.example.com;

    ssl_certificate     /etc/ssl/certs/concord.crt;
    ssl_certificate_key /etc/ssl/private/concord.key;

    location / {
        proxy_pass http://127.0.0.1:4400;
        proxy_set_header Host              $http_host;
        proxy_set_header X-Forwarded-For   $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

If another trusted proxy or CDN sits in front of nginx, use `$proxy_add_x_forwarded_for` instead of `$remote_addr` and set `CONCORD_TRUST_PROXY=2`.

### Caddy

Use `CONCORD_TRUST_PROXY=1`. By default, Caddy's `reverse_proxy` (see `deploy/Caddyfile`) strips untrusted `X-Forwarded-For` headers from external clients and sets `X-Forwarded-For` to the real peer IP:

```caddyfile
concord.example.com {
    reverse_proxy 127.0.0.1:4400
}
```

### Render

Use `CONCORD_TRUST_PROXY=1`. Render terminates TLS at its edge proxy and forwards requests over a single trusted hop with the client IP in `X-Forwarded-For`. The repository's `render.yaml` blueprint configures this automatically:

```yaml
envVars:
  - key: CONCORD_TRUST_PROXY
    value: "1"
```

---

## Verifying Your Setting with `curl`

### 1. Inspect the detected address behind your proxy

First, confirm your proxy is passing `X-Forwarded-For` and not letting a client spoof it. Run a quick check against your proxy (or a temporary echo upstream) or test Concord's sign-in rate limiter directly with a forged header:

```bash
# Send 11 bad sign-in attempts with a DIFFERENT spoofed X-Forwarded-For each time.
# With CONCORD_TRUST_PROXY=1, Concord ignores the spoofed IPs and locks out your
# real client IP on the 11th request (HTTP 429).
for i in $(seq 1 11); do
  code=$(curl -s -o /dev/null -w "%{http_code}" \
    -X POST https://concord.example.com/api/auth/signin \
    -H "Content-Type: application/json" \
    -H "X-Forwarded-For: 198.51.100.$i" \
    -d '{"email":"proxy-check@example.com","password":"wrong-password"}')
  echo "attempt $i -> HTTP $code"
done
```

Expected result when `CONCORD_TRUST_PROXY` is configured correctly:
- Attempts `1`–`10` return `401` (invalid credentials).
- Attempt `11` returns `429` (rate limit reached for your real IP, proving the forged `198.51.100.$i` values were ignored).

If attempt `11` still returns `401`, `CONCORD_TRUST_PROXY` is set too high (or your proxy is not stripping/appending `X-Forwarded-For`), allowing callers to spoof their IP.

### 2. Local direct-to-Concord hop check

You can also verify how Concord resolves `X-Forwarded-For` locally before deploying by starting Concord with `CONCORD_TRUST_PROXY=1` and sending `curl` with two addresses in `X-Forwarded-For`:

```bash
# Concord with CONCORD_TRUST_PROXY=1 selects the rightmost entry (203.0.113.50)
# as the detected client address and ignores 198.51.100.1.
curl -i -X POST http://127.0.0.1:4400/api/auth/signin \
  -H "Content-Type: application/json" \
  -H "X-Forwarded-For: 198.51.100.1, 203.0.113.50" \
  -d '{"email":"proxy-check@example.com","password":"wrong-password"}'
```

Repeating that request 11 times with `203.0.113.50` triggers `429` on the 11th attempt, while changing the rightmost entry to `203.0.113.51` immediately returns `401` (a separate bucket), confirming the detected client address is the rightmost hop.

---

## Warning: The `'unknown'` Fallback

If `clientIp()` cannot find a valid IPv4 or IPv6 address — for example because:
- `CONCORD_TRUST_PROXY` is greater than the number of entries in `X-Forwarded-For`,
- the selected `X-Forwarded-For` entry is malformed (not a valid IP after stripping optional ports/brackets), **and**
- `getConnInfo(c).remote.address` is unavailable or invalid (such as behind a Unix domain socket or a non-standard server adapter),

Concord falls back to the literal string **`"unknown"`**.

When requests fall back to `"unknown"`, **every affected user shares the same rate-limit bucket** (`signup:unknown`, `signin:unknown`, `invite:unknown`, `reset:unknown`, `google:unknown`). A small number of failed attempts from any user will then trigger `429 Too Many Requests` for all other users. Always verify that your proxy sets a valid `X-Forwarded-For` header and that `CONCORD_TRUST_PROXY` matches the exact number of trusted hops.
