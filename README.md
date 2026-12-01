# Shorten

![Shorten AI-generated concept banner](./assets/banner.jpg)

A deployable URL shortening website built with Node.js, built-in `node:sqlite`, pure-JS SVG QR codes, and zero external runtime dependencies.

For complete architecture, session context, security rules, and API documentation, see [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md).

## Screenshots

| Dark Mode | Light Mode |
| --- | --- |
| ![Shorten home screen with instant LAN QR code in dark mode](./assets/home-dark.png) | ![Shorten home screen in light mode](./assets/home-light.png) |
| ![Link Stats telemetry view in dark mode](./assets/telemetry-dark.png) | ![Link Stats telemetry view in light mode](./assets/telemetry-light.png) |

_Banner artwork above is AI-generated; the four interface images are unedited screenshots captured from the running app._

## Requirements

- Node.js `>=22.13.0` (verified on `v26.13.1`)

## Local development and tests

```bash
npm start
# Open http://localhost:3000

npm test
```

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port the HTTP server listens on |
| `HOST` | `0.0.0.0` | Bind address |
| `DB_PATH` | `./data/links.db` | SQLite database file path |
| `BASE_URL` | *(derived from Host)* | Canonical public origin (for example `https://sho.rt`) |
| `TRUST_PROXY` | `false` | Set `true` behind a reverse proxy so `X-Forwarded-Proto` and `X-Forwarded-For` are honored |
| `PREFER_LAN_ORIGIN` | `true` *(CLI)* | Replaces `localhost` with the machine's active LAN IPv4 address for phone-scannable QR codes when `BASE_URL` is unset |
| `SESSION_SECRET` | *(random per boot)* | HMAC secret for persistent signed `HttpOnly` Gmail session cookies |
| `GOOGLE_CLIENT_ID` | *(unset)* | Google OAuth 2.0 client ID for production "Continue with Google" login (enables local Gmail mode on localhost when unset) |
| `GOOGLE_CLIENT_SECRET` | *(unset)* | Google OAuth 2.0 client secret (callback path: `/auth/google/callback`) |
| `ALLOWED_GMAIL` | *(any verified)* | Optional comma-separated list of Gmail addresses permitted to sign in |
| `ALLOW_LOCAL_AUTH` | `false` | Set `true` only if you intentionally want passwordless Gmail sign-in on a non-localhost host without OAuth |

## Deploying with Docker

Mount `/data` on a persistent volume so the SQLite database survives container restarts and redeploys:

```bash
docker build -t shorten .
docker run -p 3000:3000 -v shorten_data:/data -e TRUST_PROXY=true shorten
```

If deploying to Railway, Render, Fly.io, or a VPS, attach a persistent disk at `/data`, set `DB_PATH=/data/links.db`, set `TRUST_PROXY=true`, and use `/healthz` as the health check path.
