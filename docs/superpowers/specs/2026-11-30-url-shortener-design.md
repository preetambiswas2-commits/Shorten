# URL Shortener Design Spec

## 1. Intent and Why

Build a deployable, public, self-serve URL shortening web application. Anyone visiting the site can paste a long link, click a button to shorten it, optionally specify a custom alias and expiration window, and immediately copy the shortened URL or use its QR code.

The user wants a genuine, production-deployable website (not a static mock) with a high-craft aesthetic following the **Sunlit Ceramic** visual direction chosen during brainstorming.

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Shorten any valid `http://` or `https://` URL via a single-page web form and `POST /api/links`.
- Support optional custom slugs/aliases with clear validation and conflict reporting (`409 Conflict`).
- Support optional link expiration (`never`, `24h`, `7d`, `30d`).
- Persist links across restarts in SQLite (`node:sqlite`) and resolve `GET /:slug` with fast HTTP `302` redirects.
- Generate crisp inline SVG QR codes (with SVG download) and one-click copy feedback.
- Remember the current visitor's recently created links in `localStorage` only (never exposing links created by strangers).
- Deliver the **Sunlit Ceramic** design with working Light and Dark modes, WCAG AA+ contrast, full keyboard operability, and responsive layouts from 320px phones to desktop.
- Package as a single portable Node.js service with `Dockerfile`, `PORT` / `DB_PATH` / `BASE_URL` / `TRUST_PROXY` env configuration, and `/healthz` for container hosting.

### Non-Goals
- User accounts, login, or multi-tenant link management dashboards.
- Click analytics, referrer tracking, geo maps, or A/B redirect rules.
- Marketing filler (fabricated statistics, testimonials, fake customer logos, pricing tiers, or template 4-column footers).

### Anti-Goals
- Using HTTP `301` redirects (browsers cache `301` permanently and would bypass link expiration).
- Storing links in memory or plain ephemeral files without SQLite persistence.
- Adding external runtime npm packages when Node 26 built-ins cover the stack.
- AI-slop visual patterns (purple-cyan gradients, decorative glow everywhere, dead nav links, em dashes, placeholder metrics).

## 3. Approaches Considered

1. **Single-process Node.js server + SQLite + vanilla HTML/CSS/JS (Selected)**
   - Uses built-in `node:http`, `node:sqlite`, `node:crypto`, and `node:test` on Node `>=22` (verified on `v26.13.1`).
   - Trade-off: smallest codebase, zero build step, zero runtime npm dependencies, runs identically locally and in a container. Requires a persistent disk/volume on container hosts (Railway, Render, Fly.io, VPS) so the SQLite file survives redeploys.
2. **Firebase Hosting + Cloud Functions / Cloud Run + Firestore**
   - Trade-off: serverless with native Firestore TTL expiration, but requires Firebase CLI setup, project provisioning, and billing setup.
3. **Edge / Serverless (Cloudflare Workers + D1/KV or Next.js on Vercel)**
   - Trade-off: low-latency edge scale-to-zero, but couples the codebase to vendor-specific bindings and build tooling.

**Selection:** Approach 1 was selected by the user for simplicity, portability, and end-to-end local and container testability.

## 4. Architecture and Backend Behavior

### Tech Stack and Files
- `package.json`: `"type": "module"`, `"scripts": { "start": "node server.js", "test": "node --test" }`, zero runtime dependencies.
- `server.js`: HTTP server, static file handler (`/`, `/styles.css`, `/app.js`), JSON API (`POST /api/links`, `GET /healthz`), slug redirect handler (`GET /:slug`), graceful `SIGINT`/`SIGTERM` shutdown closing HTTP server and SQLite handle.
- `lib/db.js`: SQLite initialization (`WAL` mode, `busy_timeout = 5000`), table creation, link creation, slug lookup, expired-slug reclamation.
- `lib/validate.js`: URL validation, self-origin loop protection, custom slug validation, reserved slug checks, expiry duration mapping.
- `lib/qr.js`: Pure-JS QR code encoder (Byte mode, versions 1 to 10, EC level M or L fallback, returning clean SVG markup and matrix dimensions).
- `lib/rate-limit.js`: Lightweight in-memory fixed-window per-IP rate limiter for `POST /api/links` (with explicit `shortcut:` note for multi-instance scaling).
- `public/index.html`, `public/styles.css`, `public/app.js`: Sunlit Ceramic UI and client interaction logic.
- `test/app.test.js`: Automated unit and HTTP integration tests using `node:test` and `node:assert/strict`.
- `Dockerfile`, `.dockerignore`, `README.md`: Deployment packaging and runbook.

### Data Model (SQLite)
Table `links`:
- `slug TEXT PRIMARY KEY COLLATE NOCASE`
- `target_url TEXT NOT NULL`
- `created_at INTEGER NOT NULL` (Unix ms)
- `expires_at INTEGER` (`NULL` when expiry is `never`, otherwise Unix ms)

Index: `CREATE INDEX IF NOT EXISTS idx_links_expires_at ON links(expires_at)` (for optional future pruning).

### Slug & URL Rules
- **URL validation (`target_url`):**
  - Trim whitespace; require valid `URL` parsing with `protocol` strictly `http:` or `https:`.
  - Reject empty URLs, URLs > 2048 characters, missing hostnames, and URLs whose normalized host matches the active shortener host (`BASE_URL` or request `Host`) to prevent infinite self-redirect loops. Allow standard `http://` and `https://` URLs with query strings and fragments.
- **Custom alias (`slug`, optional):**
  - If omitted or blank: auto-generate a 7-character URL-safe slug (`[a-z0-9]`, lowercase alphanumeric avoiding ambiguous symbols) via `crypto.randomInt`, retrying up to 5 times on collision.
  - If provided: trim, require `^[a-zA-Z0-9_-]{3,32}$` (stored as provided, matched case-insensitively via `COLLATE NOCASE`).
  - Block reserved paths (case-insensitive): `api`, `healthz`, `assets`, `static`, `styles.css`, `app.js`, `favicon.ico`, `robots.txt`. Return `400` with a clear field error explaining the slug is reserved.
  - Collision handling: if an active (unexpired) row exists with that slug, return `409 Conflict` (`"This custom alias is already in use. Pick another one."`). If the existing row is expired (`expires_at !== null && expires_at <= now`), delete the expired row in a transaction and insert the new link.
- **Expiry (`expires_in`, optional):**
  - Allowed enum values: `"never"` (default), `"24h"`, `"7d"`, `"30d"`. Reject unknown values with `400`.
- **Redirect & Status Codes:**
  - `POST /api/links`: `201 Created` with `{ slug, short_url, target_url, created_at, expires_at }`. Enforce 8 KB max JSON body (`413` if exceeded, `400` on malformed JSON). Rate limit (e.g., 30 creations per minute per IP -> `429 Too Many Requests` with `Retry-After`).
  - `GET /healthz`: `200 OK` `{ "ok": true }` after lightweight `SELECT 1` DB check.
  - `GET /:slug`:
    - Not found: `404 Not Found` styled HTML page with a link back to `/`.
    - Expired (`expires_at <= Date.now()`): `410 Gone` styled HTML page stating the link expired and offering a link back to `/`.
    - Active: `302 Found` with `Location: <target_url>` and `Cache-Control: no-store`.
  - Security headers on HTML/API responses: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, and `Content-Security-Policy: default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:` (using a tiny external blocking `/theme.js` in `<head>` to avoid theme flicker while keeping CSP free of `'unsafe-inline'`).

### Base URL & Environment Config
- `PORT`: default `3000`.
- `DB_PATH`: default `./data/links.db` (auto-creates parent directory).
- `BASE_URL`: optional canonical public origin (e.g. `https://sho.rt`). When unset, derive from request `Host` and protocol (`https` if `TRUST_PROXY=true` and `X-Forwarded-Proto` starts with `https`, else `http`), validating against header injection.
- `TRUST_PROXY`: `"true"` to trust `X-Forwarded-Proto` and `X-Forwarded-For` behind reverse proxies (Render, Railway, Fly.io).

## 5. Aesthetic, UI, and Accessibility Design (`antislop` Mode 1: During)

### Design Read & Dials
`Reading this as: public web utility for anyone sharing links, in a Sunlit Ceramic tactile style, dial ENERGY 2 / RHYTHM 1 / MOTION 2.`

### Palette & Verified WCAG AA Tokens
Palette kept to 2 core neutral families + 1 forest green accent + semantic error state:

- **Light Mode (Default when OS is light or user selects Light):**
  - `--bg`: `#FBF9F5` (warm alabaster)
  - `--surface`: `#FFFFFF` (elevated workbench card)
  - `--surface-subtle`: `#F6F3EC` (inputs and recent-link rows)
  - `--surface-result`: `#EEF6F1` (result highlight card)
  - `--text`: `#1C1917` (`16.63:1` on `--bg`)
  - `--text-muted`: `#57534E` (`7.26:1` on `--bg`, `7.63:1` on `--surface`)
  - `--accent`: `#155E3B` (forest green; `#FFFFFF` text on `--accent` = `7.79:1`; `--accent` text on `--bg` = `7.41:1`, on `--surface-result` = `7.08:1`)
  - `--accent-hover`: `#0F4C2F`
  - `--border`: `#8C857B` on interactive controls (`3.65:1` on `--surface`, `3.29:1` on `--surface-subtle`, passes WCAG 1.4.11 non-text 3:1); structural card border `#D8D1C4` paired with subtle elevation shadow.
  - `--error-text`: `#991B1B` on `--error-bg`: `#FEF2F2` (`7.60:1`).

- **Dark Mode (User selects Dark or OS prefers dark on first visit):**
  - `--bg`: `#121412` (deep warm slate-charcoal)
  - `--surface`: `#1B1E1B` (lifted workbench card)
  - `--surface-subtle`: `#141714` (inputs and rows)
  - `--surface-result`: `#16261D` (result highlight card)
  - `--text`: `#F5F2EB` (`16.56:1` on `--bg`, `15.05:1` on `--surface`)
  - `--text-muted`: `#B5B0A6` (`8.57:1` on `--bg`, `7.79:1` on `--surface`)
  - `--accent`: `#5CD693` (calm ceramic sage-emerald; `#0D1F15` text on `--accent` = `9.39:1`; `--accent` text on `--bg` = `10.13:1`)
  - `--accent-hover`: `#74E0A5`
  - `--border`: `#7A827A` on interactive controls (`4.25:1` on `--surface`, `4.56:1` on `--surface-subtle`)
  - `--error-text`: `#FCA5A5` on `--error-bg`: `#2B1416` (`9.11:1`).

### Typography, Radii, Elevation & Motion Rationale
- **Typography:** System humanist sans (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`) for clean instant loading with zero layout shift, paired with monospace (`ui-monospace, SFMono-Regular, Menlo, monospace`) specifically for URLs, custom slugs, and short links where character disambiguation (`l`, `1`, `I`, `0`, `O`) is functional. Fluid heading scale with `clamp(1.75rem, 4vw, 2.5rem)`.
- **Radius hierarchy:** Workbench card `16px`, result card `12px`, inputs and recent rows `10px`, primary CTA and Copy button `999px` pill (avoiding pill-everything).
- **Elevation:** Single soft drop shadow reserved exclusively for the main workbench card so the form anchors the page; all secondary rows sit flat with crisp borders.
- **Motion (`MOTION 2`):** Button hover step + active press detent, smooth height/opacity reveal when the result card appears, disabled under `@media (prefers-reduced-motion: reduce)`. Zero infinite loops or scroll-jacking.

### Layout, Copy & States
- **Header:** Compact bar with editable wordmark `Shorten` (plain text, marked in HTML comment for brand replacement per R-23) and a single working `Theme: Light / Dark` toggle button (`aria-pressed`). No ghost nav links (R-24).
- **Main Workbench (`<main>`):**
  - Single `<h1>`: `Shorten and share any link.`
  - One concise subhead explaining what the tool does (no buzzwords, no em dashes, no fake counts).
  - Form:
    - Long URL input (`type="url"`, visible `<label for="long-url">Destination URL</label>`), clear inline validation.
    - Primary button: `Shorten link` (`min-height: 44px`).
    - Custom options row (clean 2-column responsive layout collapsing to 1 column on narrow screens):
      - Custom alias input (`<label for="custom-slug">Custom alias (optional)</label>`) with inline prefix indicator showing current origin `/`.
      - Expiry select (`<label for="expires-in">Expires</label>`): `Never`, `24 hours`, `7 days`, `30 days`.
  - **UI States (R-27):**
    - *Loading:* Submit button disabled (`cursor: not-allowed`), label reads `Shortening...`, `aria-busy="true"`.
    - *Error:* Alert banner (`role="alert"`) with icon + plain next-step text (e.g., invalid URL format, alias already taken, network error).
    - *Result:* Highlighted card displaying the clickable short link, target URL (truncated with full `title`), expiry status, `Copy link` button (with live status text `Copied`), and inline SVG QR code + `Download SVG` button.
    - *Recent Links (`localStorage`, max 8 items):*
      - Empty state: `Links you shorten in this browser appear here so you can copy them again.`
      - Populated state: clean list with short link, original URL, expiry badge (if any), `Copy` button, and `Remove` button (`aria-label`) to clear from local history.
- **Footer:** One plain factual line (`Short links redirect with HTTP 302 and stop working automatically when an expiration time passes.`).
- **Accessibility:** Skip link to `#main`, visible `2px` `:focus-visible` ring in `--accent` with `2px` offset, `cursor: pointer` on all enabled interactive controls, `>= 44px` tap targets on mobile, `320px` to `1440px` reflow without horizontal overflow.

## 6. Left to the Builder

- Exact QR code SVG encoder implementation details (Galois field RS error correction + byte-mode encoding + mask selection for versions 1 to 10) and verification that generated QR SVGs are valid, well-formed, and match reference patterns in tests.
- Exact CSS layout breakpoints, fluid spacing tokens, and pre-paint theme script setup (keeping CSP clean without `'unsafe-inline'` if using a tiny blocking `<script src="/theme.js">` in `<head>`).
- Interactive click-through verification across desktop (`1440px`) and mobile (`390px`, `320px`) breakpoints in both Light and Dark themes before delivery.
