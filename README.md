# Shorten

![Node.js >=22.13.0](https://img.shields.io/badge/Node.js-%3E%3D22.13.0-092430?style=flat-square)
![Zero Runtime Dependencies](https://img.shields.io/badge/dependencies-zero-F2AE23?style=flat-square&labelColor=092430)
![Storage node:sqlite](https://img.shields.io/badge/storage-node%3Asqlite-092430?style=flat-square)
![QR ISO/IEC 18004](https://img.shields.io/badge/QR-ISO%2FIEC%2018004-092430?style=flat-square)

Zero-dependency URL shortener, ISO/IEC 18004 SVG QR code generator, and privacy-scoped link telemetry server built on Node.js built-ins and SQLite.

## Highlights

- **Zero runtime dependencies**: runs entirely on Node.js standard modules (`node:http`, `node:sqlite`, `node:crypto`, `node:zlib`) and vanilla ES modules (`npm` installs nothing at runtime).
- **Pure-JS SVG QR codes**: deterministic Byte-mode encoder (`lib/qr.js`, shared directly with browsers at `/qr.js`) supporting Versions 1 to 10 (up to 271 UTF-8 bytes), Error Correction Level M with Level L fallback, and an ISO-compliant 4-module quiet zone.
- **Phone-scannable LAN links**: in local development when `BASE_URL` is unset, `getLanIPv4()` automatically resolves an active local IPv4 address (`PREFER_LAN_ORIGIN=true`) so generated QR codes open on mobile devices on the same network instead of resolving to `localhost`.
- **Anonymous vs. Gmail mode separation**: signed-out visitors get clean link creation, instant QR download, and browser-local storage with zero tracking UI; signing in with Gmail unlocks `/telemetry` (redirect velocity, device classes, referrers, and interactive click-flow topology) and signed claim transfers via `shorten_anon`.
- **Hardened HTTP and SQLite core**: WAL journaling, memory-mapped reads, bounded LRU slug cache, static and dynamic Brotli/Gzip compression with `ETag` `304`, fixed-window IP rate limiting, SSRF target URL filtering, signed `HttpOnly` cookies, and same-origin mutation checks.
- **Dark and light UI**: pre-paint theme initialization (`/theme.js`), interactive WebGL curl-noise backdrop (`public/fluid.js`), live link-morph visualization (`public/signal-viz.js`), and built-in `/docs`, `/privacy`, and `/terms` pages.

## Quick Start

Requires **Node.js `>=22.13.0`**.

```bash
git clone https://github.com/preetambiswas2-commits/Shorten.git
cd Shorten
npm start
```

Open `http://localhost:3000` in your browser, or create a link over HTTP:

```bash
curl -sS -X POST http://localhost:3000/api/links \
  -H "Content-Type: application/json" \
  -d '{"target_url":"https://example.com/article","slug":"launch","expires_in":"7d"}'
```

Run the automated test suite (`node --test`):

```bash
npm test
```

## Architecture

```text
.
├── server.js            HTTP server, compression, CSP headers, LAN origin resolver, routes
├── lib/
│   ├── auth.js          HMAC-SHA256 cookies, anon claim proof, Google OAuth 2.0 helper
│   ├── db.js            node:sqlite WAL store, LRU cache, event recording, telemetry queries
│   ├── qr.js            ISO/IEC 18004 Byte-mode QR encoder and SVG renderer (/qr.js)
│   ├── rate-limit.js    Bounded O(1) fixed-window per-IP rate limiter
│   └── validate.js      Target URL SSRF filter, slug validation, Gmail & expiry parsers
├── public/
│   ├── index.html       Shortener workbench UI
│   ├── telemetry.html   Signed-in Link Stats observatory UI
│   ├── docs.html        Plain-language documentation page
│   ├── privacy.html     Privacy notice
│   ├── terms.html       Terms of use
│   ├── styles.css       Dark & light design tokens, layout, responsive rules
│   ├── theme.js         Synchronous pre-paint dark/light theme initializer
│   ├── app.js           Workbench controller, QR rendering, local vault, account modal
│   ├── telemetry.js     Telemetry polling, flow diagram, and timeline charts
│   ├── fluid.js         Interactive WebGL / Canvas 2D liquid background
│   ├── signal-viz.js    Live URL-to-QR morph canvas
│   └── subpage.js       Shared theme & auth chrome for static pages
├── test/                Unit, QR decode, HTTP/security integration, and UI tests
├── Dockerfile           Non-root Node 24 container with persistent /data volume
└── package.json
```

## API

| Method & Path | Purpose |
|---|---|
| `GET /healthz` | Readiness check verifying SQLite connectivity (`200` / `503`) |
| `POST /api/links` | Create a short link (`target_url`, optional `slug`, optional `expires_in`: `never`, `24h`, `7d`, `30d`) |
| `GET /api/links` | List links for the signed-in Gmail account or `?slugs=...` query |
| `DELETE /api/links/:slug` | Delete a link owned by the signed-in user |
| `POST /api/links/claim` | Attach browser-created slugs verified by `shorten_anon` to the signed-in account |
| `GET /:slug` | Redirect to `target_url` (`302`), returning `410` if expired or `404` if missing |
| `GET /api/me` | Session state, OAuth availability, and resolved `shareOrigin` |
| `GET /api/telemetry` | Signed-in metrics snapshot (`?window=1h\|24h\|7d`) |
| `GET /auth/google` | Redirect to Google OAuth 2.0 consent flow (when configured) |
| `POST /auth/local` | Localhost-only passwordless Gmail session (when OAuth is unset) |
| `POST /auth/logout` | Clear active session cookie |

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port the HTTP server listens on |
| `HOST` | `0.0.0.0` | Network interface bind address |
| `DB_PATH` | `./data/links.db` | SQLite database file path |
| `BASE_URL` | *(from `Host`)* | Canonical public origin (for example `https://sho.rt`) |
| `TRUST_PROXY` | `false` | Set `true` behind a reverse proxy to honor `X-Forwarded-Proto` and `X-Forwarded-For` |
| `PREFER_LAN_ORIGIN` | `true` *(CLI)* | Resolves `localhost` share/QR URLs to your LAN IPv4 address when `BASE_URL` is unset |
| `SESSION_SECRET` | *(random per boot)* | HMAC secret for signing session, OAuth state, and anonymous claim cookies |
| `GOOGLE_CLIENT_ID` | *(unset)* | Google OAuth 2.0 client ID for production sign-in |
| `GOOGLE_CLIENT_SECRET` | *(unset)* | Google OAuth 2.0 client secret (callback path: `/auth/google/callback`) |
| `ALLOWED_GMAIL` | *(any verified)* | Optional comma-separated list of permitted Gmail addresses |
| `ALLOW_LOCAL_AUTH` | `false` | Set `true` only to intentionally allow passwordless Gmail sign-in off localhost |

## Docker

Mount `/data` on a persistent volume so the SQLite database survives container restarts:

```bash
docker build -t shorten .
docker run -p 3000:3000 -v shorten_data:/data -e TRUST_PROXY=true shorten
```

For PaaS deployments (Railway, Render, Fly.io, or a VPS), attach a persistent disk at `/data`, set `DB_PATH=/data/links.db` and `TRUST_PROXY=true`, and configure `/healthz` as the health check path.
