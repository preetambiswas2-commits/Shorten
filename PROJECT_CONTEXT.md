# Shorten — Complete Engineering, Product & Session Context Handoff

> Purpose: Complete self-contained technical and product documentation for **Shorten**, capturing the architecture, security hardening, performance optimizations, design system, dark/light theme implementation, user-requested refinements from the full build session, verification benchmarks, and deployment rules so any engineer or AI assistant opening `shorten-upload.zip` has 100% of the context immediately.

---

## 1. Executive Summary

**Shorten** is a zero-runtime-dependency, single-process Node.js URL shortener, pure-JS SVG QR code generator, and privacy-scoped telemetry observatory backed by built-in `node:sqlite`.

- **Runtime:** Node.js `>=22.13.0` (`"type": "module"`, verified on `Node.js v26.13.1`), **zero npm runtime dependencies** (`package.json` has no `dependencies` or `devDependencies`).
- **Built-in Stack:** `node:http`, `node:sqlite` (`DatabaseSync`), `node:crypto`, `node:zlib`, `node:fs`, `node:path`, `node:url`, and `node:test` + `node:assert/strict`.
- **Frontend Stack:** Native semantic HTML5, modern CSS custom properties (`public/styles.css`), vanilla ES modules (`app.js`, `telemetry.js`, `subpage.js`, `fluid.js`, `signal-viz.js`, `/qr.js` shared directly with backend), and a synchronous pre-paint CSP-safe theme initializer (`/theme.js`).
- **Core Split Between Anonymous and Authenticated Modes:**
  - **Anonymous visitors (`/`):** Clean short links, custom aliases, expiration windows (`Forever`, `24h`, `7d`, `30d`), instant SVG QR generation/download, and browser `localStorage` vault — **zero tracking UI, no telemetry links, and zero click stats leaked**.
  - **Gmail-authenticated users (`/` + `/telemetry`):** Sign in via Google OAuth 2.0 (when `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET` are set) or passwordless localhost Gmail session (`POST /auth/local`), claim locally created browser links via signed proof cookie (`shorten_anon`), and unlock private **Link Stats** (`/telemetry`) showing real SQLite redirect counts, timestamps, device classes, referring hosts, interactive Sankey click-flow topology, and 24-bucket velocity charts.

---

## 2. Full Session Evolution & Non-Negotiable Product Rules

The codebase started from Commit `0cd64a62` (`Sunlit Ceramic` MVP design spec) and evolved through these explicit user-driven iterations:

1. **Color Palette System (60 / 30 / 10 Rule):**
   - Adopted **Petrol Blue (`60%`)**, **Ivory (`30%`)**, and **Saffron Gold (`10%`)**.
   - Verified WCAG AA+ contrast across both **Dark Mode** (`[data-theme="dark"]` / `:root` default, `#092430` Petrol ground + `#F8F4EA` Ivory cards + `#F2AE23`/`#7D4800` Saffron accents) and **Light Mode** (`[data-theme="light"]`, `#F8F4EA` Ivory silk ground + `#FFFCF5` elevated cards + `#092430` Petrol ink + `#8A5000`/`#7D4800`/`#F2AE23` Saffron accents).
2. **User-Friendly Plain-English Copywriting:**
   - Replaced developer jargon with friendly copy understandable to non-technical users (`"Short, memorable links built to share."`, `"For links longer than the article / Instant QR codes / Custom names"`, `"Long website link"`, `"Custom ending (optional)"`, `"Keep link active"`, `"Link Stats"`, `"Where clicks come from and go"`, `"Clicks over time"`, `"Typed directly or QR"`).
   - Dedicated subpages (`/docs`, `/privacy`, `/terms`) explain how shortening, QR codes, Gmail saving, expiration, and privacy work in plain English.
   - **Rule (`test/ui.test.js` enforced):** Zero em dashes anywhere in served HTML or JS assets.
3. **Strict Anonymous vs. Gmail Telemetry Separation:**
   - Added personal Gmail / Google OAuth authentication (`lib/auth.js`) and separated Link Stats onto `/telemetry`.
   - When signed out: `#telemetry-nav-btn`, `#footer-stats-link`, and `#hero-stats-spec` carry `hidden` (`[hidden] { display: none !important; }`), `GET /api/links` omits `redirects`, `owner_email`, `claimable`, and `last_clicked_at`, and `GET /api/telemetry` returns `401`.
   - Anonymous link ownership proof uses a signed `HttpOnly` cookie (`shorten_anon`) listing up to 32 browser-created slugs so another logged-in user cannot hijack unowned custom slugs via `/api/links/claim`.
4. **Interactive Visualizations & Pointer Lighting:**
   - **`fluid.js`:** Interactive full-screen WebGL curl-noise marble/silk liquid backdrop with mouse wake velocity, concentric click/submit/error ripples, and automatic 18-strand Canvas 2D fallback (`webglcontextlost` safe, `prefers-reduced-motion` compliant, pauses on `document.hidden`). Also drives subtle `--mx`/`--my` cursor lighting (`data-hover="1"`) on cards, KPI tiles, vault rows, and QR preview boxes.
   - **`signal-viz.js`:** Context-specific Link-to-QR Morph visualizer inside `.signal-stage` animating sprawling long-URL lines collapsing through a glowing interlocking chain-link portal into a compact `/alias` capsule and micro-QR tile. Live-updates as the user types in `#target-url` or `#custom-slug`.
   - Removed `"Try an example"` (`#sample-url-btn`) and fake `"Service status: Online"` footer badges per user feedback.
5. **Redesigned Footer & Elevated Header/Content Aesthetics:**
   - Header uses a sticky translucent frosted bar (`backdrop-filter: blur(16px)`) with frosted pill `.header-control` buttons (`Create a link`, `Link Stats`, `Connect Gmail` / user email pill, and `#theme-toggle`).
   - Content cards feature crisp inner top bevel highlights (`--card-bevel`), top Saffron accent rules and tabular numerals on `/telemetry` KPI cards, divider-separated breakdown groups, and horizontal Saffron gradient bar fills.
   - Footer uses a theme-adaptive frosted architectural layout (`Open Source MIT` pill, tagline, and 3 balanced link columns: `Product`, `Guides`, `Legal`, plus `Ad-free · Instant QR · Clean sharing` bottom bar), keeping all footer links `>= 44px` tall.
6. **Dark & Light Mode (`public/theme.js` + CSS Tokens):**
   - Added `/theme.js` executed synchronously in `<head>` across all HTML pages (`/`, `/telemetry`, `/docs`, `/privacy`, `/terms`, and server-rendered `404`/`410`/error status pages) so `data-theme` is resolved from `localStorage` (`shorten-theme`) or `prefers-color-scheme: light` before first paint with zero flash while complying with strict CSP (`script-src 'self'`).
   - Compact `#theme-toggle` button in the header collapses cleanly to a `44x44px` circular icon button below `480px` viewport width.
7. **Heavy Security Audit, Performance Optimizations & Expanded Test Suite:**
   - Hardened validation, cookie/CORS/CSRF boundaries, rate limiting (`O(1)` saturation eviction), SQLite pragmas/indexes/statement caching/LRU slug cache, QR encoder memoization/inlining, Brotli + Gzip compression caching, WebGL `OES_standard_derivatives` + DPR cap, `IntersectionObserver` canvas pausing, and `/telemetry` silent-poll diffing.
   - Expanded `node --test` suite to **29 tests** covering unit logic, SSRF, full ISO 18004 QR decoding/syndromes across v1–v10, LAN share-origin resolution, concurrency races, HTTP protocol edge cases, compression, UI contracts, and accessibility CSS rules.
8. **Phone-Scannable QR Codes Without `localhost` (`getLanIPv4`, `margin = 4`):**
   - Detected two reasons phones failed when scanning codes created from `http://localhost:3000/`: (a) `short_url` previously echoed `http://localhost:3000/...`, which resolves to the phone itself rather than the host computer; (b) QR SVG default margin (`2`) was half of ISO/IEC 18004's `4`-module quiet zone.
   - `server.js` now exports `getLanIPv4()` (cached 5s TTL prioritizing physical interfaces `en0`/`en1`/`eth0`/`wlan0`) and resolves a phone-reachable `shareOrigin` (`http://<LAN_IP>:<port>`) when `preferLanOrigin: true` (default in CLI entrypoint unless `BASE_URL` is set or `PREFER_LAN_ORIGIN=false`), updating `/api/me` (`shareOrigin`), `/api/links` (`base_origin` + `short_url`), `POST /api/links`, `/api/telemetry`, `#origin-prefix` in `app.js`, and blocking `shareOrigin` in `selfHosts` while preserving same-origin CSRF checks on `localhost`.
   - Upgraded default quiet zone in `renderQrSvg` / `app.js` to `margin = 4` and enlarged `.qr-preview` to `128px × 128px` (verified directly on live screenshot PNG using macOS Apple `Vision` `VNDetectBarcodesRequest`).

---

## 3. Complete File Inventory

Total tracked codebase: **29 files** (`10,506+` lines total across source, styles, pages, docs, and tests).

| File | Lines | Purpose & Key Exports |
|---|---|---|
| `package.json` | 13 | ESM manifest (`"type": "module"`, Node `>=22.13.0`, scripts `start`, `test`) |
| `Dockerfile` | 19 | `node:24-slim` non-root (`USER node`) container exposing `3000` with `/data` volume (`DB_PATH=/data/links.db`) |
| `.dockerignore` / `.gitignore` | 11 / 8 | Excludes `.git`, `data/`, `*.db*`, `docs/`, `.superpowers/`, `.taste-skill/`, `shots/`, `node_modules/` |
| `README.md` | 45 | Quick start, environment variable table, Docker deploy instructions |
| `PROJECT_CONTEXT.md` | — | This complete context & handoff guide |
| `server.js` | 1176 | HTTP server, CSP & security headers, Brotli/Gzip compression, ETag `304`, static cache, LAN share-origin resolver, auth/API/redirect routes, retention pruner. Exports `getLanIPv4`, `resolveOrigin`, `createApp` |
| `lib/auth.js` | 251 | Cookie parsing (null-prototype anti-pollution), HMAC-SHA256 tokens, Google OAuth2 exchange, anon claim proof cookies. Exports `SESSION_COOKIE_NAME`, `OAUTH_STATE_COOKIE_NAME`, `ANON_CLAIM_COOKIE_NAME`, `parseCookies`, `formatCookie`, `createAuthManager` |
| `lib/db.js` | 589 | SQLite initialization (`WAL`, `16MB` cache, `64MB` mmap), schema migration, covering indexes, cached prepared statements, `4096`-entry coherent LRU cache, telemetry queries. Exports `openDatabase`, `createLink`, `findLink`, `recordLinkEvent`, `listLinks`, `claimLinks`, `deleteOwnedLink`, `pruneExpiredLinks`, `getTelemetrySnapshot`, `pingDb` |
| `lib/qr.js` | 478 | Pure-JS ISO/IEC 18004 QR Byte-mode encoder (versions 1–10, EC Level M/L fallback), memoized RS polynomials, strided penalty evaluation, SVG renderer (`margin = 4` default quiet zone). Exports `encodeQrMatrix`, `renderQrSvg` |
| `lib/rate-limit.js` | 39 | Bounded-capacity fixed-window per-key rate limiter (`maxEntries` default `10_000`, `O(1)` eviction). Exports `createRateLimiter` |
| `lib/validate.js` | 197 | Reserved slug blocklist, URL validation + trailing-dot normalization + SSRF/RFC1918/IPv6-mapped hex blocking, custom slug validation, Gmail format check, expiry parser. Exports `RESERVED_SLUGS`, `EXPIRY_MS`, `validateTargetUrl`, `validateCustomSlug`, `validateGmailAddress`, `parseExpiry` |
| `public/theme.js` | 146 | Synchronous pre-paint theme resolver (`localStorage` `'shorten-theme'` + `prefers-color-scheme`), `#theme-toggle` icon/ARIA sync, subscriber bus (`window.__shortenTheme`) |
| `public/styles.css` | 2164 | Full 60/30/10 Dark & Light tokens, sticky frosted header, workbench/QR (`128px`)/vault UI, telemetry observatory grid, 3-column frosted footer, responsive breakpoints (`840px`, `600px`, `480px`, `400px`), pointer hover lighting, reduced-motion overrides |
| `public/fluid.js` | 579 | Interactive WebGL curl-noise shader (`OES_standard_derivatives` + finite-diff fallback, `dpr <= 1.25`), 18-strand 2D fallback, surface `--mx`/`--my` hover lighting controller. Exports `createFluidField` |
| `public/signal-viz.js` | 416 | Canvas 2D Link-to-QR Morph visualizer (`IntersectionObserver` off-screen pause, `e.offsetX` tracking, compact mobile label truncation). Exports `createSignalVisualizer` |
| `public/app.js` | 711 | Home page controller: form submission, LAN `#origin-prefix` sync, `margin = 4` QR preview + SVG download, clipboard copy, `localStorage` vault sync, `/api/me` + `/api/links` + `/api/links/claim`, Gmail modal, theme subscription |
| `public/telemetry.js` | 1104 | `/telemetry` dashboard controller: Gmail gate + modal, silent 5s poll with snapshot signature diffing, Sankey flow diagram canvas, 24-bucket velocity/cumulative canvas, bar charts, event feed, link list, clean sign-out |
| `public/subpage.js` | 17 | Shared script for `/docs`, `/privacy`, `/terms`: mounts `fluid.js` with live theme subscription and toggles signed-in nav/footer `Link Stats` visibility via `/api/me` |
| `public/index.html` | 318 | Main shortener shell |
| `public/telemetry.html` | 317 | Private Link Stats dashboard & Gmail gate shell |
| `public/docs.html` | 133 | Plain-English user guide + self-hosting/API docs |
| `public/privacy.html` | 121 | Plain-English Privacy Policy |
| `public/terms.html` | 120 | Plain-English Terms of Use |
| `test/validate.test.js` | 110 | Unit tests for URL/SSRF/trailing-dot, slug boundaries/reserved names, Gmail, expiry |
| `test/db.test.js` | 205 | Unit tests for CRUD, case-insensitive alias reclaim, LRU cache coherence (`4,250` rows), pruning, O(1) rate limiter (`6,000` keys), multi-link telemetry aggregation |
| `test/qr.test.js` | 203 | Unit tests for v1–v10 matrix structure, ISO `margin = 4` SVG, full format/deinterleaving/RS syndrome=0/UTF-8 decode across v1–v10, capacity boundaries, determinism |
| `test/server.test.js` | 656 | Integration tests: CRUD, 302/404/410, proxy/origin/SSRF/JSON limits, OAuth/local auth, CSRF/Content-Type/anon-claim hijack defense, Brotli/Gzip, `HEAD`, `If-None-Match`, 405s, 50-way slug race + 200 parallel redirects, LAN `shareOrigin` resolution |
| `test/ui.test.js` | 108 | Static HTML shell accessibility, zero em dashes across HTML/JS assets, CSS token/contrast/reduced-motion/44px checks |

---

## 4. Database Schema, Indexes & Caching (`lib/db.js`)

### SQLite Pragmas (`openDatabase`)
- Always: `PRAGMA busy_timeout = 5000;`, `PRAGMA temp_store = MEMORY;`, `PRAGMA cache_size = -16000;` (~16 MB page cache).
- Disk DBs (`dbPath !== ':memory:'`): `PRAGMA journal_mode = WAL;`, `PRAGMA synchronous = NORMAL;`, `PRAGMA mmap_size = 67108864;` (64 MB mmap).

### Tables & Schema Migration
```sql
CREATE TABLE IF NOT EXISTS links (
  slug TEXT PRIMARY KEY COLLATE NOCASE,
  target_url TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  owner_email TEXT
);
CREATE INDEX IF NOT EXISTS idx_links_expires_at ON links(expires_at);
CREATE INDEX IF NOT EXISTS idx_links_owner ON links(owner_email, created_at DESC);

CREATE TABLE IF NOT EXISTS link_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL COLLATE NOCASE,
  occurred_at INTEGER NOT NULL,
  event_type TEXT NOT NULL, -- 'create' | 'redirect' | 'expired'
  referrer_host TEXT,
  device_kind TEXT          -- 'Desktop' | 'Mobile' | 'Client / API' | 'Direct'
);
CREATE INDEX IF NOT EXISTS idx_events_slug_time ON link_events(slug, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_slug_type_time ON link_events(slug, event_type, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_time ON link_events(occurred_at DESC);
```
*(Automatically migrates older DB files lacking `owner_email` via `PRAGMA table_info(links)` + `ALTER TABLE`.)*

### Caching & Performance Details
- **`DB_STATE` (`WeakMap<db, { cache, s }>`):**
  - Pre-compiles and caches all hot SQL statements including owner-scoped telemetry queries (`listByOwner`, `ownerCreates`, `ownerWindowEvents`, `ownerSlugDevices`, `ownerReferrers`, `ownerRecentEvents`, `pruneEvents`, `pruneLinks`, `selectOwner`).
  - `getTelemetrySnapshot` derives `devices` totals in JavaScript directly from `slugDeviceRows`, avoiding an extra SQLite `GROUP BY` join scan on every 5s poll, and fetches only `(e.occurred_at, e.event_type)` for `windowEvents`.
  - **Coherent LRU Redirect Cache (`LINK_CACHE_LIMIT = 4096`):** `findLink(db, slug, nowMs)` reads/promotes cached rows keyed by `slug.toLowerCase()`, still evaluates `expires_at <= nowMs` against `nowMs` on every hit, and evicts oldest entry on cap overflow. Cache entries are invalidated cleanly in `createLink`, `claimLinks`, `deleteOwnedLink`, and cleared on `pruneExpiredLinks`.
- **Automatic Retention Cleanup:** `server.js` runs an `.unref()` hourly timer pruning links expired by more than 30 days (`pruneExpiredLinks(db, now() - 30 * 86_400_000)`) while preserving recent expired links so visitors still receive HTTP `410 Gone`.

---

## 5. HTTP API & Routing Specification (`server.js`)

- **Security Headers Applied Globally (`applySecurityHeaders`):**
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin` (overridden to `no-referrer` on OAuth callback responses)
  - `X-Frame-Options: DENY`
  - `Cross-Origin-Opener-Policy: same-origin`
  - `Cross-Origin-Resource-Policy: same-origin`
  - `Permissions-Policy: geolocation=(), microphone=(), camera=(), payment=(), usb=()`
  - `Content-Security-Policy: default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'`

- **Compression & Caching (`serveFile`, `writeBody`):**
  - Static routes (`staticRoutes` Map in `server.js`): `/`, `/telemetry`, `/docs`, `/privacy`, `/terms`, `/styles.css`, `/theme.js`, `/app.js`, `/telemetry.js`, `/fluid.js`, `/signal-viz.js`, `/subpage.js`, `/qr.js`.
  - Static files are cached in RAM keyed cleanly by `(mtimeMs, size)` alongside pre-compressed **Brotli (quality 11)** and **Gzip (level 9)** buffers, plus weak `ETag` supporting `If-None-Match` comma-separated tags and `*` (`304 Not Modified`).
  - Dynamic JSON/HTML responses (`>= 256` bytes) negotiate **Brotli (quality 4)** first, then **Gzip (level 4)**, with `Vary: Accept-Encoding` and `Cache-Control: no-store`.

- **Route Table:**

| Method & Path | Rate Limiter | Purpose / Response Codes |
|---|---|---|
| `GET`/`HEAD` `/healthz` | None | DB `SELECT 1` ping -> `200 { ok: true }` or `503 { ok: false }`; other methods `405` (`Allow: GET, HEAD`) |
| `GET`/`HEAD` `/robots.txt` | None | `200 text/plain` |
| `GET`/`HEAD` `/favicon.ico` | None | `204` |
| `GET`/`HEAD` static assets | None | `200` compressed + `ETag`, `304` on `If-None-Match` |
| `GET` `/api/me` | None | `200 { authenticated, oauthConfigured, user }`; other methods `405` |
| `GET` `/auth/google` | `authLimiter` (15/min) | `302` to Google OAuth2 when configured (sets `shorten_oauth_state` cookie), else `503` |
| `GET` `/auth/google/callback` | None | Timing-safe OAuth state check, code exchange, allowlist check, sets `shorten_session` cookie -> `302 /` (or HTML `400`/`403`/`502`) |
| `POST` `/auth/local` | `authLimiter` (15/min) | Localhost passwordless Gmail login (blocked if OAuth configured or non-loopback without `ALLOW_LOCAL_AUTH=true`); validates same-origin + JSON (`405`/`403`/`415`/`400`/`200`) |
| `POST` `/auth/logout` | None | Same-origin CSRF check, clears `shorten_session` -> `200 { ok: true }` |
| `GET` `/api/links?slugs=...` | None | Lists owner links (plus click stats when signed in) or anonymous `slugs` scoped strictly to `owner_email IS NULL` (omits telemetry fields when signed out) |
| `POST` `/api/links` | `limiter` (30/min default) | Same-origin CSRF + `application/json` + `8192`-byte limit (`413`), creates link -> `201`, sets/appends signed `shorten_anon` cookie if anonymous, `409` on active alias conflict |
| `POST` `/api/links/claim` | `apiLimiter` (60/min) | Requires signed-in session (`401`); transfers `owner_email IS NULL` links ONLY if present in signed `shorten_anon` cookie; clears `shorten_anon` |
| `DELETE` `/api/links/:slug` | `apiLimiter` (60/min) | Requires signed-in session (`401`) + matching `owner_email` -> `200 { ok: true }` or `404` |
| `GET` `/api/telemetry?window=1h\|24h\|7d` | `apiLimiter` (60/min) | Requires signed-in session (`401` when logged out); returns full summary, 24-bucket timeline, links, devices, slugDevices, top-6 referrers, 20 recent events |
| `GET`/`HEAD` `/:slug` | None | `SLUG_SAFE_RE` (`/^[a-zA-Z0-9_-]{3,32}$/`) lookup -> `302` (`Location`, `Cache-Control: no-store`), `410` expired HTML page, or `404` missing HTML page. **`HEAD` skips `recordLinkEvent` so link unfurlers/health checks do not inflate click counts.** |

*(Protocol-relative request targets starting with `//` or missing leading `/` immediately return `400 Malformed request URL.`.)*

---

## 6. Security & Validation Rules (`lib/auth.js`, `lib/validate.js`, `lib/rate-limit.js`)

1. **URL & SSRF Protection (`validateTargetUrl`):**
   - Requires `typeof raw === 'string'`, max `2048` chars, zero ASCII control chars (`[\u0000-\u001F\u007F]`), valid `URL` with `http:` or `https:`, and no embedded `username`/`password` phishing credentials.
   - Blocks `localhost`, `*.localhost`, `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10` (CGNAT), `127.0.0.0/8`, `169.254.0.0/16` (cloud metadata/link-local), `172.16.0.0/12`, `192.168.0.0/16`, `224.0.0.0/4+` (multicast/broadcast), `::`, `::1`, `fc00::/7` (ULA), `fe80::/10` (IPv6 link-local), `ff00::/8`, AND IPv4-mapped IPv6 in both dotted-quad and Node canonical hex forms (`[::ffff:7f00:1]`, `[::ffff:a9fe:a9fe]`, etc.).
   - Normalizes authorities with `normalizeHostAuthority` (stripping trailing `.` FQDNs before `:port`) against `BASE_URL` and request `Host` to block trailing-dot self-loop bypasses (`https://SHO.RT./x`).
   - Returns `parsed.href` so Unicode URLs (paths/queries) are percent-encoded safely for HTTP `Location` headers.
2. **Reserved Slugs (`RESERVED_SLUGS` in `lib/validate.js`):**
   - `api`, `auth`, `docs`, `privacy`, `terms`, `healthz`, `assets`, `static`, `telemetry`, `styles.css`, `app.js`, `theme.js`, `fluid.js`, `signal-viz.js`, `telemetry.js`, `subpage.js`, `qr.js`, `favicon.ico`, `robots.txt`.
   - Slugs require `^[a-zA-Z0-9_-]{3,32}$` (case-preserved visually, unique case-insensitively in SQLite via `COLLATE NOCASE`).
3. **Auth & Cookie Security (`lib/auth.js`):**
   - `parseCookies` returns `Object.create(null)`, drops `__proto__`, `constructor`, `prototype`, caps header at `8192` bytes / `50` pairs.
   - Tokens use `base64url(JSON) + '.' + hmac_sha256_base64url` verified via fixed-length `crypto.timingSafeEqual`, enforcing finite numeric `exp > nowMs`, `HttpOnly; SameSite=Lax`, plus `Secure` whenever `originInfo.isHttps` is true.
   - `assertSameOriginMutation` blocks `Sec-Fetch-Site: cross-site` and cross-origin `Origin` headers; `assertJsonContentType` enforces `application/json`.
4. **Rate Limiting (`lib/rate-limit.js`):**
   - `createRateLimiter` maintains insertion-ordered `Map` capped at `maxEntries` (`10_000` default). When saturated, sweeps expired keys every 64th overflow check and evicts oldest entry in strictly `O(1)` time.

---

## 7. Design System & Performance Architecture (`public/`)

### Palette & Verified WCAG AA Tokens (`public/styles.css`)
- **Dark Mode (`:root, [data-theme="dark"]`):**
  - Background: `#092430` Petrol Blue (`--bg`), `#F8F4EA` Ivory (`--surface`), `rgba(248, 244, 234, 0.96)` (`--surface-elevated`), `#0B2733` (`--text`), `#2B4C59` (`--text-muted`), `#F2AE23` (`--accent`), `#7D4800` (`--accent-text` for crisp contrast on Ivory).
  - Header/Footer: `rgba(6, 25, 34, 0.68)` sticky header with `16px` blur + `rgba(13, 46, 61, 0.78)` pill controls + `#F2AE23` icons; `rgba(6, 25, 34, 0.86)` footer with gradient Saffron hairline top border (`::before`).
- **Light Mode (`[data-theme="light"]`):**
  - Background: `#F8F4EA` Warm Ivory silk (`--bg`), `#FFFCF5` elevated cards (`--surface`), `#092430` Petrol ink (`--text`, `--hero-text`), `#2B4C59` (`--hero-muted`), `#8A5000` (`--hero-accent`), `#7D4800` (`--footer-heading`).
  - Contrast verified mathematically against worst-case fluid core (`#D2DCE0`): `#092430` = `11.52:1`, `#2B4C59` = `6.60:1`, `#8A5000` = `4.66:1`, `#7D4800` on `#FFFCF5` = `7.32:1`.
  - Header/Footer: `rgba(248, 244, 234, 0.78)` sticky frosted header + `rgba(255, 252, 245, 0.9)` controls; `rgba(235, 228, 212, 0.9)` frosted parchment footer.

### Frontend Optimization & Accessibility Highlights
- **WebGL Fluid Backdrop (`public/fluid.js`):** Uses `OES_standard_derivatives` (`dFdx(f)`, `dFdy(f)`) when available to compute surface gradients with `1` instead of `3` `fluidField` noise evaluations per pixel, caps DPR at `1.25`, falls back smoothly to finite differences or 18-strand Canvas 2D on WebGL failure/context loss, tracks fine pointers to update card `--mx`/`--my` lighting, and pauses when `document.hidden` or `prefers-reduced-motion: reduce`.
- **Link-to-QR Visualizer (`public/signal-viz.js`):** Automatically pauses `requestAnimationFrame` when scrolled out of viewport via `IntersectionObserver`, uses `e.offsetX`/`e.offsetY` (zero forced reflow on hover), and switches URL preview label to left-aligned 14-char truncation at compact (`< 420px`) widths so mobile `375px` never clips.
- **Telemetry Dashboard (`public/telemetry.js`):** Computes `computeSnapshotSignature` on silent 5-second background polls so idle polls with unchanged metrics skip DOM reconstruction, preserve Sankey droplet phases, and avoid re-triggering CSS/WAAPI bar-grow animations; signing out from `/telemetry` updates state directly from `/auth/logout` without triggering a spurious `/api/telemetry` `401`.
- **Interactive Hit Targets & Motion:** Minimum `44px` interactive height enforced on header buttons, form inputs/buttons, row actions, and all 10 footer links; `prefers-reduced-motion: reduce` disables CSS transitions, entrance/exit keyframe animations, hover transforms, JS count-ups, and canvas animation loops.

---

## 8. Verified Tests & Benchmarks

Run via `npm test` (`node --test`):

- **Latest Test Run Result:** **`29 / 29` passing, `0` failed, `0` skipped** (`duration_ms ~1674ms`).
  - `test/db.test.js` (8 tests): link lifecycle, case-insensitive active conflict + expired reclaim, `4,250`-entry LRU cache coherence + time expiry + pruning, `6,000`-key O(1) rate limiter stress (`12.94ms`–`48.12ms`), multi-link device/referrer/timeline snapshot verification.
  - `test/qr.test.js` (5 tests): finder/timing/dark-module structural checks across versions 1–10, ISO `margin = 4` SVG default, **full ISO/IEC 18004 format/block-deinterleave/RS syndrome=0/UTF-8 decode across v1–v10**, exact capacity boundaries (`14`/`15`/`213`/`214`/`271` bytes + `272` rejection), multibyte emoji UTF-8 capacity (`67` emojis = `268` bytes pass; `68` = `272` throws), SVG escaping & determinism.
  - `test/validate.test.js` (4 tests): trailing-dot FQDNs, localhost/loopback/RFC1918/CGNAT/ULA/link-local/hex-IPv4-mapped-IPv6 blocking, public IP passthrough, non-string safety, slug boundaries & all 19 reserved slugs, Gmail & expiry parsing.
  - `test/server.test.js` (10 tests): HTTP `200`/`201`/`302`/`304`/`400`/`401`/`403`/`404`/`405`/`409`/`410`/`413`/`415`/`429`, `TRUST_PROXY` (`X-Forwarded-Proto` + rightmost `X-Forwarded-For`), OAuth/local auth split & loopback lock, CSRF & anon-claim proof, Brotli (`br`) & Gzip negotiation, comma/`*` `If-None-Match`, `HEAD` routes (verifying zero redirect inflation), protocol-relative `//` & malformed `%` safety, **50 simultaneous writers racing one slug (1 win `201`, 49 `409`) + 200 concurrent redirects verified `totalRedirects === 200`**, and `preferLanOrigin` resolving non-localhost LAN URLs with `BASE_URL` override.
  - `test/ui.test.js` (2 tests): checks all 5 HTML shells (`/`, `/telemetry`, `/docs`, `/privacy`, `/terms`), single `<h1>`, zero em dashes across HTML & all 8 JS modules, `/theme.js` & `#theme-toggle` presence, Petrol/Ivory/Saffron tokens in `[data-theme="dark"]` & `[data-theme="light"]`, `[hidden]`, `:focus-visible`, `44px` targets, and `prefers-reduced-motion`.
- **Standalone Benchmarks & Real Camera / Browser Checks Observed During Build Session:**
  - **Apple Vision QR Decode (`VNDetectBarcodesRequest`):** Verified decoding directly against the live browser screenshot PNG showing `http://172.20.10.2:3000/hgcovqx` (`Vision decoded directly from live screenshot: ["http://172.20.10.2:3000/hgcovqx"]`).
  - **QR Encoder:** `300` encodes across v1–v10 took `203.38ms` (`~0.68ms` avg per QR).
  - **HTTP Redirect Throughput (in-memory SQLite + LRU + event log):** `500` concurrent `GET /:slug` requests completed in `249.3ms` (`~2,005 req/s`).
  - **Compression:** Serving cached Brotli shrinks core static HTML/CSS/JS + `/qr.js` bundle from `180,966` bytes raw to `41,131` bytes (`77%` savings vs. raw, `14%` smaller than Gzip `47,584` bytes).
  - **Live Browser Verification (`http://localhost:3000/`, `/telemetry`, `/docs`):** Verified at `1440×900` desktop and `375×812` mobile across both Dark and Light modes (including `localStorage` reload persistence, frosted sticky header, 3-column footer contrast/wrapping, KPI/Sankey/velocity canvas interaction, anonymous -> Gmail sign-in -> telemetry -> sign-out flow, and live `172.20.10.2:3000` LAN redirect) with `0` console errors and `0` horizontal overflow.

---

## 9. Deployment, Environment Variables & Zip Packaging

### Local Development
```bash
npm start   # http://localhost:3000 (auto-detects active LAN IPv4 for phone-scannable QR codes)
npm test    # Runs all 29 automated tests via node --test
```
*(Sandbox note: HTTP integration tests bind `127.0.0.1:0`, so in restricted sandboxes `npm test` needs local socket permission; phones scanning the LAN QR code must be on the same Wi-Fi/Hotspot subnet with port `3000` reachable through the host firewall.)*

### Environment Variables
| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Server listen port |
| `HOST` | `0.0.0.0` | Server bind address |
| `DB_PATH` | `./data/links.db` | SQLite database file path (parent directory auto-created) |
| `BASE_URL` | *(from `Host` / LAN)* | Canonical public origin (e.g. `https://sho.rt`) |
| `TRUST_PROXY` | `false` | Set `true` behind TLS reverse proxies to honor `X-Forwarded-Proto` & rightmost `X-Forwarded-For` |
| `PREFER_LAN_ORIGIN` | `true` *(CLI)* | Replaces `localhost` with active LAN IPv4 for `short_url`/QR when `BASE_URL` is unset |
| `SESSION_SECRET` | *(random 32B/boot)* | Persistent HMAC secret for `shorten_session` / `shorten_anon` / OAuth state cookies |
| `GOOGLE_CLIENT_ID` | *(unset)* | Google OAuth 2.0 client ID |
| `GOOGLE_CLIENT_SECRET` | *(unset)* | Google OAuth 2.0 client secret (`/auth/google/callback`) |
| `ALLOWED_GMAIL` | *(any verified)* | Optional comma-separated email allowlist |
| `ALLOW_LOCAL_AUTH` | `false` | Only set `true` if intentionally allowing passwordless Gmail auth on non-loopback hosts without OAuth |

### Creating `shorten-upload.zip`
Built from `/Users/preetam/.gemini/antigravity/scratch/` excluding `.git/`, `data/` runtime DBs, `docs/`, and scratch `.superpowers/` files:
```bash
rm -f shorten-upload.zip
zip -rq shorten-upload.zip url-shortener \
  -x "url-shortener/.git/*" "url-shortener/data/*" "url-shortener/.superpowers/*" "url-shortener/docs/*"
```
