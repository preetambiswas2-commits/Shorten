# Shorten

A deployable URL shortening website built with Node.js, built-in `node:sqlite`, pure-JS SVG QR codes, and zero external runtime dependencies.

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

## Deploying with Docker

Mount `/data` on a persistent volume so the SQLite database survives container restarts and redeploys:

```bash
docker build -t shorten .
docker run -p 3000:3000 -v shorten_data:/data -e TRUST_PROXY=true shorten
```

If deploying to Railway, Render, Fly.io, or a VPS, attach a persistent disk at `/data`, set `DB_PATH=/data/links.db`, set `TRUST_PROXY=true`, and use `/healthz` as the health check path.
