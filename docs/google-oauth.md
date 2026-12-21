# Google OAuth client setup

Step-by-step instructions for creating a Google OAuth 2.0 client in Google Cloud Console and wiring it into Concord. For how Google sign-in behaves with sign-up codes, invitations, and existing password accounts, see [`google-signin.md`](./google-signin.md). For the OAuth security model (PKCE, state, nonce, and `SameSite=Lax` flow cookie), see [`SECURITY-MODEL.md`](./SECURITY-MODEL.md#google-oauth).

## 1. Choose your public origin

Concord derives the OAuth callback URL directly from `CONCORD_PUBLIC_URL` (`services/api/src/auth-api.ts`):

```text
<CONCORD_PUBLIC_URL>/api/auth/google/callback
```

- **Production:** Set `CONCORD_PUBLIC_URL` to an `https://` origin without a trailing slash (for example `https://concord.example.com`). Plain HTTP is rejected outside local development.
- **Local development:** With `CONCORD_PUBLIC_URL` unset, Concord defaults to `http://127.0.0.1:4400` (or `http://127.0.0.1:<CONCORD_PORT>`), so the callback URL is `http://127.0.0.1:4400/api/auth/google/callback`. Always open the dashboard on `http://127.0.0.1:4400` rather than `http://localhost:4400` so the browser origin, cookies, and redirect URI match.

## 2. Configure the OAuth consent screen

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and select or create a Google Cloud project.
2. Navigate to **Google Auth Platform → Overview** (or **APIs & Services → OAuth consent screen**) and select **Get started**.
3. Enter **App information**:
   - **App name:** e.g. `Concord` (or your organization's name for this deployment).
   - **User support email:** an address monitored by your operations team.
4. Choose **Audience**:
   - **Internal:** restricts sign-in to accounts in your Google Workspace organization (no Google verification required).
   - **External:** allows any Google account. While the app is in **Testing** status, only Google accounts explicitly listed under **Test users** can sign in; publish the app to **In production** when ready for general users.
5. Enter **Contact Information** (developer contact email), review the policy, and create the consent screen.
6. Under **Data Access → Add or remove scopes**, confirm that Concord only requests standard non-sensitive OpenID Connect scopes:
   - `openid`
   - `email` (`.../auth/userinfo.email`)
   - `profile` (`.../auth/userinfo.profile`)

   Concord uses these scopes exclusively to read `sub`, `email`, `email_verified`, and `name` from the ID token. Do not add Drive, Gmail, or other restricted scopes.

## 3. Create the Web application OAuth client

1. Navigate to **Google Auth Platform → Clients** (or **APIs & Services → Credentials**) and click **Create client** (or **Create Credentials → OAuth client ID**).
2. Set **Application type** to **Web application**.
3. Give the client a recognizable **Name** (for example `Concord Production` or `Concord Local Dev`).
4. Under **Authorized JavaScript origins**, you may leave the list empty or add `<CONCORD_PUBLIC_URL>` (Concord performs a server-side authorization-code exchange with PKCE and does not use browser-side Google Identity Services).
5. Under **Authorized redirect URIs**, click **Add URI** and enter the exact callback URL:
   - Production example: `https://concord.example.com/api/auth/google/callback`
   - Local development example: `http://127.0.0.1:4400/api/auth/google/callback`

   Google compares redirect URIs byte-for-byte: scheme (`http` vs `https`), host (`127.0.0.1` vs `localhost`), port, path, casing, and lack of a trailing slash must all match `<CONCORD_PUBLIC_URL>/api/auth/google/callback`.
6. Click **Create** and copy the **Client ID** and **Client secret**.

## 4. Configure Concord

Add both values to `.env` (see [`../.env.example`](../.env.example) and [`CONFIGURATION.md`](./CONFIGURATION.md)) or your deployment platform's secret manager, then restart Concord:

```dotenv
CONCORD_PUBLIC_URL=https://concord.example.com
CONCORD_GOOGLE_CLIENT_ID=1234567890-example.apps.googleusercontent.com
CONCORD_GOOGLE_CLIENT_SECRET=your-client-secret
```

For container deployments using mounted secret files (Docker Secrets / Kubernetes), set `CONCORD_GOOGLE_CLIENT_SECRET_FILE` instead of `CONCORD_GOOGLE_CLIENT_SECRET` (do not set both at the same time):

```dotenv
CONCORD_GOOGLE_CLIENT_ID=1234567890-example.apps.googleusercontent.com
CONCORD_GOOGLE_CLIENT_SECRET_FILE=/run/secrets/google-client-secret
```

- Google sign-in buttons appear in the dashboard only when both client ID and client secret are configured.
- Setting only one of the two variables causes Concord to refuse to start (`services/api/src/config.ts`).

### Local development checklist

1. In `.env`, leave `CONCORD_PUBLIC_URL` unset (or set `CONCORD_PUBLIC_URL=http://127.0.0.1:4400`) and set `CONCORD_GOOGLE_CLIENT_ID` and `CONCORD_GOOGLE_CLIENT_SECRET`.
2. Register `http://127.0.0.1:4400/api/auth/google/callback` under **Authorized redirect URIs** in your dev OAuth client.
3. If using Vite dev mode (`pnpm dev`), open the URL whose origin matches `CONCORD_PUBLIC_URL` (the API server at `http://127.0.0.1:4400` or update `CONCORD_PUBLIC_URL` and the redirect URI to the dev proxy origin).
4. If the consent screen is in **Testing** mode, add your developer Gmail/Workspace address under **Audience → Test users**.

## 5. Dashboard error codes

When `/api/auth/google/callback` cannot complete sign-in or linking, Concord redirects to `/#/signin?error=<code>` (or `/#/settings?error=<code>` when linking an existing account). The dashboard (`apps/web/src/Auth.tsx`) renders these messages:

| Error code | Dashboard message | Cause and resolution |
|---|---|---|
| `google_exists` | "An account with this email already exists. Sign in with its password, then connect Google under Settings." | A password-based Concord account already uses this email. Sign in with the password first and click **Connect Google** in **Settings**. |
| `google_unverified` | "Google has not verified that email address, so it cannot be used to sign in." | Google's ID token returned `email_verified !== true`. Verify the address on the Google account and retry. |
| `google_cancelled` | "Google sign-in was cancelled." | The user clicked Cancel on Google's consent screen, or Google returned an `error` query parameter (such as `access_denied`). |
| `google_failed` | "Google sign-in did not complete. Try again." | The OAuth state cookie was missing/expired (10-minute window) or mismatched, the token exchange with `oauth2.googleapis.com/token` failed, or ID token claims (`iss`, `aud`, `exp`, `nonce`, `sub`, `email`) failed validation. Check server logs (`google sign-in: ...`), clock sync, and client secret. |
| `google_mismatch` | "Connect the Google account that uses the same email address as your Concord account." | While linking Google in **Settings** or accepting an invitation, the chosen Google account's email did not match the signed-in or invited address. |
| `google_invalid_email` | "Google did not provide a valid email address. Check the account and try again." | The email returned by Google did not pass Concord's email validation. |
| `signup_code` | "New workspaces need a valid sign-up code from the operator of this server." | `CONCORD_SIGNUP=code` is enabled and no valid one-time code was supplied before clicking **Sign up with Google**. Generate one with `pnpm concord signup-code`. |

Any unrecognized error code falls back to the `google_failed` message.

## 6. Common Google Cloud Console errors

- **`Error 400: redirect_uri_mismatch`**: The `redirect_uri` Concord sent (`<CONCORD_PUBLIC_URL>/api/auth/google/callback`) does not exactly match any entry in **Authorized redirect URIs**. Check `http` vs `https`, `127.0.0.1` vs `localhost`, port number, and trailing slashes. Changes in Google Cloud Console can take up to 5 minutes to propagate.
- **`Error 403: access_denied` (app in Testing mode)**: The consent screen is **External** and still in **Testing**, and the user's Google account is not listed under **Test users**. Add the address to **Test users** or publish the app.
- **`Error 403: org_internal`**: The consent screen is set to **Internal**, and the user tried signing in with a personal Gmail account or a different Google Workspace domain.
- **`Error 401: invalid_client` / server log `token endpoint answered 401`**: `CONCORD_GOOGLE_CLIENT_ID` or `CONCORD_GOOGLE_CLIENT_SECRET` has a typo, extra whitespace, or belongs to a deleted/rotated secret. Re-copy both values from **Google Auth Platform → Clients** and restart Concord.
- **`google_failed` immediately on local dev**: Check that you opened `http://127.0.0.1:4400` (not `http://localhost:4400`). Starting OAuth on `localhost` sets the state cookie on `localhost`, while Google redirects back to `127.0.0.1`, where that cookie is absent.
