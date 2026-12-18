# API Reference — Error Handling and Response Shape

All Concord API endpoints return JSON. Error responses use a consistent shape:

```json
{
  "error": "Human-readable explanation of what went wrong."
}
```

Errors are mapped centrally in `app.onError` (`services/api/src/api.ts`), alongside middleware checks for origin verification (`403`) and request body size limits (`413`).

---

## Error Status Mapping

| Error Class / Source | HTTP Status | Headers | Typical Message | Recommended Client Action |
|---|---|---|---|---|
| `Invalid`, `Rejected` | `400 Bad Request` | — | `"request body must be JSON"`, `"This invitation is no longer valid. Ask for a new one."`, `"This reset link is no longer valid."` | Fix the request payload, parameter, or expired token and retry. |
| `Unauthorized` | `401 Unauthorized` | — | `"Sign in to continue."`, `"Email or password is incorrect."`, `"Sign in as <email> to accept this invitation."` | Redirect the user to sign in (or prompt for credentials). |
| `Forbidden` | `403 Forbidden` | — | `"Only workspace owners can do that."`, `"This request did not come from the Concord dashboard."`, `"Google has not verified this email address."` | Do not retry as-is; surface the permission/origin error to the user. |
| `NotFound` | `404 Not Found` | — | `"No such asset."`, `"No such reconciliation run."` | Confirm the resource ID exists in the active workspace. |
| `Conflict` | `409 Conflict` | — | `"An account with this email already exists."`, `"This tab is showing a different workspace. Reload it."` | Prompt the user to reload, switch workspaces, or sign in instead of signing up. |
| `bodyLimit` middleware | `413 Content Too Large` | — | `"That upload is too large."` | Reduce payload size (16 KiB on `/api/auth/*`, 10 MiB on CSV uploads, 128 KiB elsewhere). |
| `TooMany` | `429 Too Many Requests` | `Retry-After: <seconds>` | `"Too many requests. Try again in a moment."` | Wait for the number of seconds in `Retry-After` before retrying. |
| `ChainError` | `502 Bad Gateway` | — | Upstream Stellar RPC or Horizon error message | Retry with backoff; check configured RPC/Horizon endpoints if persistent. |
| Unhandled / unexpected error | `500 Internal Server Error` | — | `"Something went wrong on the server."` | Show a generic error and inspect server logs (internal details are logged server-side, never returned to callers). |

`HTTPException` instances from Hono return their own response directly (`err.getResponse()`).

---

## Example JSON Error Bodies

### `400 Bad Request` (`Invalid` / `Rejected`)

```http
HTTP/1.1 400 Bad Request
Content-Type: application/json; charset=UTF-8

{
  "error": "This reset link is no longer valid."
}
```

### `401 Unauthorized` (`Unauthorized`)

```http
HTTP/1.1 401 Unauthorized
Content-Type: application/json; charset=UTF-8

{
  "error": "Sign in to continue."
}
```

### `403 Forbidden` (`Forbidden` / Origin Check)

```http
HTTP/1.1 403 Forbidden
Content-Type: application/json; charset=UTF-8

{
  "error": "This request did not come from the Concord dashboard."
}
```

### `409 Conflict` (`Conflict`)

```http
HTTP/1.1 409 Conflict
Content-Type: application/json; charset=UTF-8

{
  "error": "This tab is showing a different workspace. Reload it."
}
```

### `429 Too Many Requests` (`TooMany`)

```http
HTTP/1.1 429 Too Many Requests
Content-Type: application/json; charset=UTF-8
Retry-After: 42

{
  "error": "Too many requests. Try again in a moment."
}
```

### `502 Bad Gateway` (`ChainError`)

```http
HTTP/1.1 502 Bad Gateway
Content-Type: application/json; charset=UTF-8

{
  "error": "Stellar RPC request failed."
}
```

### `500 Internal Server Error` (Generic Fallback)

```http
HTTP/1.1 500 Internal Server Error
Content-Type: application/json; charset=UTF-8

{
  "error": "Something went wrong on the server."
}
```
