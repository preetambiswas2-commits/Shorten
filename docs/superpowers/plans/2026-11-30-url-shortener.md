# URL Shortener Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and verify a deployable public URL shortening website using Node.js, SQLite, pure-JS SVG QR codes, and the Sunlit Ceramic light/dark UI.

**Architecture:** One Node.js (`>=22.13`) HTTP service backed by `node:sqlite` (`WAL` mode) serves the static frontend (`public/`) and shared pure-JS QR SVG encoder (`/qr.js`), accepts link creations via `POST /api/links`, and handles `302` redirects (`410` when expired, `404` when missing) on `GET /:slug`. Visitor link history stays local in `localStorage` so users never see links shortened by strangers.

**Tech Stack:** Node.js (`v26.13.1` locally; `>=22.13.0` built-in `node:http`, `node:sqlite`, `node:crypto`, `node:test`), vanilla HTML/CSS/ES modules, Docker (`node:24-slim`).

**Spec:** [2026-11-30-url-shortener-design.md](file:///Users/preetam/.gemini/antigravity/scratch/url-shortener/docs/superpowers/specs/2026-11-30-url-shortener-design.md)

## Global Constraints

- Node.js `>=22.13.0` built-ins only; zero external runtime npm dependencies.
- `antislop` Mode 1 (DURING) applies to all UI, CSS, and copy: no em dashes (`—`), no fabricated stats/testimonials, no dead nav links, no generic buzzwords, verified WCAG AA contrast (`>= 4.5:1` text, `>= 3.0:1` interactive borders) in both Light and Dark themes, `>= 44px` touch targets, visible `:focus-visible` outlines, `cursor: pointer` on enabled interactive controls, `prefers-reduced-motion: reduce` support, and full Delivery Gate verification.
- Redirects MUST return HTTP `302 Found` with `Cache-Control: no-store` (never `301`).
- Custom aliases match `^[a-zA-Z0-9_-]{3,32}$` (`COLLATE NOCASE` in SQLite), block reserved paths, and reclaim expired custom aliases inside a transaction.
- `ponytail` discipline: smallest complete implementation per task, no speculative config/abstractions, explicit `shortcut:` comments on known single-instance limits.

## Review Focus

- **Self-redirect loop:** submitting a `target_url` pointing to the shortener's own `Host` or `BASE_URL` must fail with `400` (`field: "target_url"`). Pinned in Task 1 and Task 4.
- **Duplicate active vs expired custom alias:** creating a second link with an active custom alias returns `409 Conflict`, while creating with an already-expired custom alias replaces the expired row and succeeds (`201`). Pinned in Task 2.
- **Oversized or invalid JSON payloads:** `POST /api/links` rejects payloads larger than `8192` bytes with `413` and invalid JSON with `400` without crashing. Pinned in Task 4.
- **Proxy origin and host-header validation:** `short_url` uses `https://` when `TRUST_PROXY=true` and `X-Forwarded-Proto: https` (when `BASE_URL` is unset), and malformed `Host` headers return `400`. Pinned in Task 4.
- **Long short-URL QR encoding:** QR SVG encoder handles short URLs up to ~150+ UTF-8 bytes (Versions 1 to 10) and emits valid `<svg>` markup with `viewBox` and `<path>`. Pinned in Task 3.

---

### Task 1: Project Scaffold and Input Validation

**Files:**
- Create: `.gitignore`
- Create: `package.json`
- Create: `lib/validate.js`
- Test: `test/validate.test.js`

**Interfaces:**
- Consumes: nothing
- Produces (`lib/validate.js`):
  - `RESERVED_SLUGS: Set<string>`
  - `EXPIRY_MS: Record<'never' | '24h' | '7d' | '30d', number | null>`
  - `validateTargetUrl(raw: unknown, opts?: { selfOrigin?: string, selfHost?: string }): { ok: true, url: string } | { ok: false, error: string, field: 'target_url' }`
  - `validateCustomSlug(raw: unknown): { ok: true, slug: string | null } | { ok: false, error: string, field: 'slug' }`
  - `parseExpiry(raw: unknown, nowMs?: number): { ok: true, expiresAt: number | null } | { ok: false, error: string, field: 'expires_in' }`

- [ ] **Step 1: Initialize git, `.gitignore`, and `package.json`**

Create `.gitignore` (excluding `data/`, `.superpowers/`, `.taste-skill/`, `shots/`, `*.db*`) and `package.json` with `"type": "module"`, `"engines": { "node": ">=22.13.0" }`, and `"scripts": { "start": "node server.js", "test": "node --test" }`. Run `git init` inside `/Users/preetam/.gemini/antigravity/scratch/url-shortener`.

- [ ] **Step 2: Write failing validation tests in `test/validate.test.js`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateTargetUrl, validateCustomSlug, parseExpiry } from '../lib/validate.js';

test('validateTargetUrl accepts http/https and rejects unsafe or self-referential URLs', () => {
  assert.deepEqual(
    validateTargetUrl('  https://example.com/path?a=1#h  ', { selfHost: 'sho.rt', selfOrigin: 'https://sho.rt' }),
    { ok: true, url: 'https://example.com/path?a=1#h' }
  );
  assert.equal(validateTargetUrl('', {}).ok, false);
  assert.equal(validateTargetUrl('javascript:alert(1)', {}).ok, false);
  assert.equal(validateTargetUrl('ftp://example.com', {}).ok, false);
  assert.equal(validateTargetUrl('https://' + 'a'.repeat(2050) + '.com', {}).ok, false);
  const selfHit = validateTargetUrl('https://sho.rt/abc', { selfHost: 'sho.rt', selfOrigin: 'https://sho.rt' });
  assert.equal(selfHit.ok, false);
  assert.equal(selfHit.field, 'target_url');
});

test('validateCustomSlug handles blank, valid, invalid format, and reserved slugs', () => {
  assert.deepEqual(validateCustomSlug(''), { ok: true, slug: null });
  assert.deepEqual(validateCustomSlug(undefined), { ok: true, slug: null });
  assert.deepEqual(validateCustomSlug('  Launch-26_a  '), { ok: true, slug: 'Launch-26_a' });
  assert.equal(validateCustomSlug('ab').ok, false);
  assert.equal(validateCustomSlug('bad/slug').ok, false);
  assert.equal(validateCustomSlug('API').ok, false);
  assert.equal(validateCustomSlug('healthz').ok, false);
  assert.equal(validateCustomSlug('qr.js').ok, false);
});

test('parseExpiry maps allowed windows and rejects unknown values', () => {
  assert.deepEqual(parseExpiry(undefined, 1000), { ok: true, expiresAt: null });
  assert.deepEqual(parseExpiry('never', 1000), { ok: true, expiresAt: null });
  assert.deepEqual(parseExpiry('24h', 1000), { ok: true, expiresAt: 1000 + 86_400_000 });
  assert.deepEqual(parseExpiry('7d', 1000), { ok: true, expiresAt: 1000 + 604_800_000 });
  assert.deepEqual(parseExpiry('30d', 1000), { ok: true, expiresAt: 1000 + 2_592_000_000 });
  const bad = parseExpiry('99d', 1000);
  assert.equal(bad.ok, false);
  assert.equal(bad.field, 'expires_in');
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `node --test test/validate.test.js`
Expected: FAIL (`Cannot find module '../lib/validate.js'`)

- [ ] **Step 4: Implement `lib/validate.js`**

Implement `RESERVED_SLUGS` (`api`, `healthz`, `assets`, `static`, `styles.css`, `app.js`, `theme.js`, `qr.js`, `favicon.ico`, `robots.txt`), `EXPIRY_MS`, `validateTargetUrl`, `validateCustomSlug`, and `parseExpiry` matching the signatures and edge cases above (URL length checked after trim against 2048, protocol strictly `http:` or `https:`, `selfHost`/`selfOrigin` case-insensitive comparison).

- [ ] **Step 5: Run test to verify it passes and commit**

Run: `node --test test/validate.test.js`
Expected: PASS (3/3 tests)
Commit: `git add .gitignore package.json lib/validate.js test/validate.test.js && git commit -m "feat: add project scaffold and input validation"`

---

### Task 2: SQLite Persistence and Rate Limiter

**Files:**
- Create: `lib/db.js`
- Create: `lib/rate-limit.js`
- Test: `test/db.test.js`

**Interfaces:**
- Consumes: `RESERVED_SLUGS` (`./validate.js`), `randomInt` (`node:crypto`), `DatabaseSync` (`node:sqlite`)
- Produces (`lib/db.js`):
  - `openDatabase(dbPath: string): DatabaseSync`
  - `createLink(db: DatabaseSync, opts: { targetUrl: string, customSlug?: string | null, expiresAt?: number | null, nowMs?: number }): { ok: true, link: { slug: string, target_url: string, created_at: number, expires_at: number | null } } | { ok: false, reason: 'conflict' | 'exhausted' }`
  - `findLink(db: DatabaseSync, slug: string, nowMs?: number): { status: 'missing' } | { status: 'expired', link: object } | { status: 'active', link: object }`
  - `pingDb(db: DatabaseSync): boolean`
- Produces (`lib/rate-limit.js`):
  - `createRateLimiter(opts: { windowMs: number, maxRequests: number }): { check(key: string, nowMs?: number): { allowed: boolean, retryAfterSeconds: number } }`

- [ ] **Step 1: Write failing tests in `test/db.test.js`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, createLink, findLink, pingDb } from '../lib/db.js';
import { createRateLimiter } from '../lib/rate-limit.js';

test('createLink generates unique 7-char slugs and resolves active/missing/expired', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shorten-db-'));
  const db = openDatabase(path.join(dir, 'nested', 'links.db'));
  assert.equal(pingDb(db), true);

  const created = createLink(db, { targetUrl: 'https://example.com/1', expiresAt: 2000, nowMs: 1000 });
  assert.equal(created.ok, true);
  assert.match(created.link.slug, /^[a-z0-9]{7}$/);

  assert.equal(findLink(db, created.link.slug, 1500).status, 'active');
  assert.equal(findLink(db, created.link.slug, 2000).status, 'expired');
  assert.equal(findLink(db, 'unknown', 1500).status, 'missing');
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('custom alias conflicts case-insensitively when active and reclaims when expired', () => {
  const db = openDatabase(':memory:');
  const first = createLink(db, { targetUrl: 'https://example.com/a', customSlug: 'Launch', expiresAt: 2000, nowMs: 1000 });
  assert.equal(first.ok, true);

  const dup = createLink(db, { targetUrl: 'https://example.com/b', customSlug: 'launch', expiresAt: null, nowMs: 1500 });
  assert.deepEqual(dup, { ok: false, reason: 'conflict' });

  const reclaimed = createLink(db, { targetUrl: 'https://example.com/c', customSlug: 'launch', expiresAt: null, nowMs: 2500 });
  assert.equal(reclaimed.ok, true);
  assert.equal(reclaimed.link.target_url, 'https://example.com/c');
  assert.equal(findLink(db, 'LAUNCH', 2600).link.target_url, 'https://example.com/c');
  db.close();
});

test('rate limiter blocks excess requests within window and resets after window', () => {
  const limiter = createRateLimiter({ windowMs: 10_000, maxRequests: 2 });
  assert.equal(limiter.check('1.2.3.4', 1000).allowed, true);
  assert.equal(limiter.check('1.2.3.4', 2000).allowed, true);
  const blocked = limiter.check('1.2.3.4', 3000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1);
  assert.equal(limiter.check('1.2.3.4', 11_001).allowed, true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/db.test.js`
Expected: FAIL (`Cannot find module '../lib/db.js'`)

- [ ] **Step 3: Implement `lib/db.js` and `lib/rate-limit.js`**

- In `lib/db.js`: ensure parent folder exists when `dbPath !== ':memory:'`, open `DatabaseSync`, set `PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;` (skip WAL failure harmlessly for `:memory:`), create `links` table (`slug TEXT PRIMARY KEY COLLATE NOCASE`, `target_url TEXT NOT NULL`, `created_at INTEGER NOT NULL`, `expires_at INTEGER`) and `idx_links_expires_at`. Implement `createLink` inside `BEGIN IMMEDIATE` / `COMMIT` (rolling back on error) so expired-slug reclamation and random-slug retry (up to 5 attempts, skipping `RESERVED_SLUGS`) are atomic.
- In `lib/rate-limit.js`: fixed-window per-key map with automatic pruning of expired entries once size exceeds `5000`, and a `shortcut:` comment noting single-process memory state.

- [ ] **Step 4: Run test to verify it passes and commit**

Run: `node --test test/db.test.js`
Expected: PASS (3/3 tests)
Commit: `git add lib/db.js lib/rate-limit.js test/db.test.js && git commit -m "feat: add sqlite store and rate limiter"`

---

### Task 3: Offline Pure-JS QR SVG Generator

**Files:**
- Create: `lib/qr.js`
- Test: `test/qr.test.js`

**Interfaces:**
- Consumes: nothing (standard JS only, safe in both Node ES modules and browser ES modules)
- Produces (`lib/qr.js`):
  - `encodeQrMatrix(text: string): { size: number, version: number, modules: Uint8Array }`
  - `renderQrSvg(text: string, opts?: { margin?: number, label?: string }): string`

- [ ] **Step 1: Write failing QR tests in `test/qr.test.js`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeQrMatrix, renderQrSvg } from '../lib/qr.js';

test('encodeQrMatrix handles short and long URLs across versions 1-10 with valid finder patterns', () => {
  const shortQr = encodeQrMatrix('https://sho.rt/abc1234');
  assert.ok(shortQr.version >= 1 && shortQr.version <= 10);
  assert.equal(shortQr.size, 17 + 4 * shortQr.version);
  assert.equal(shortQr.modules.length, shortQr.size * shortQr.size);
  // Top-left finder pattern outer border top-left corner and inner 3x3 center must be dark (1)
  assert.equal(shortQr.modules[0], 1);
  assert.equal(shortQr.modules[3 * shortQr.size + 3], 1);
  assert.equal(shortQr.modules[7 * shortQr.size + 7], 0); // separator ring

  const longUrl = 'https://my-deployed-url-shortener.example.com/' + 'a'.repeat(110);
  const longQr = encodeQrMatrix(longUrl);
  assert.ok(longQr.version >= 4 && longQr.version <= 10);
  assert.equal(longQr.modules.length, longQr.size * longQr.size);
});

test('renderQrSvg returns valid self-contained SVG with viewBox and single path', () => {
  const svg = renderQrSvg('https://sho.rt/launch', { margin: 2, label: 'QR code for short link' });
  assert.match(svg, /^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /viewBox="0 0 \d+ \d+"/);
  assert.match(svg, /aria-label="QR code for short link"/);
  assert.match(svg, /<path d="M/);
  assert.ok(svg.endsWith('</svg>'));
});

test('encodeQrMatrix rejects empty or over-capacity text cleanly', () => {
  assert.throws(() => encodeQrMatrix(''), /empty/i);
  assert.throws(() => encodeQrMatrix('x'.repeat(300)), /too long/i);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/qr.test.js`
Expected: FAIL (`Cannot find module '../lib/qr.js'`)

- [ ] **Step 3: Implement ISO-compliant QR encoder in `lib/qr.js`**

Implement Byte-mode QR code generation for Versions 1 to 10 (EC level M, falling back to L for payloads above M capacity up to 271 UTF-8 bytes) using GF(256) polynomial arithmetic (`0x11d`), finder/alignment/timing/dark-module/format/version bit placement, 8-mask penalty scoring (pick lowest penalty mask), and SVG rendering (`rect` background + merged horizontal `<path>` runs using `currentColor` for modules or crisp explicit contrast). Escape `label` safely for XML attribute output.

- [ ] **Step 4: Run test to verify it passes and commit**

Run: `node --test test/qr.test.js`
Expected: PASS (3/3 tests)
Commit: `git add lib/qr.js test/qr.test.js && git commit -m "feat: add pure-js qr svg generator"`

---

### Task 4: HTTP Server, Redirects, Security Headers, and Deployment Packaging

**Files:**
- Create: `server.js`
- Create: `Dockerfile`
- Create: `.dockerignore`
- Create: `README.md`
- Test: `test/server.test.js`

**Interfaces:**
- Consumes: `lib/db.js`, `lib/validate.js`, `lib/rate-limit.js`, `lib/qr.js`
- Produces (`server.js`):
  - `createApp(opts?: { dbPath?: string, baseUrl?: string, trustProxy?: boolean, rateLimitMax?: number, rateLimitWindowMs?: number, publicDir?: string }): { server: http.Server, db: DatabaseSync, close(): Promise<void> }`
  - `resolveOrigin(req: http.IncomingMessage, opts: { baseUrl?: string, trustProxy?: boolean }): { ok: true, origin: string, host: string } | { ok: false }`

- [ ] **Step 1: Write failing HTTP integration tests in `test/server.test.js`**

Create minimal placeholder `public/` check or test with temp `publicDir` in `server.test.js` covering:
- `GET /healthz` -> `200 { ok: true }`
- `POST /api/links` -> `201` with `short_url`, `slug`, `target_url`, `expires_at`
- `GET /:slug` -> `302` with exact `Location` and `Cache-Control: no-store`
- Expired link `GET /:slug` -> `410` HTML response
- Missing link `GET /:slug` -> `404` HTML response
- Duplicate active custom alias -> `409` JSON error
- Self-redirect loop `target_url` matching origin -> `400` (`field: 'target_url'`)
- Oversized JSON (> 8192 bytes) -> `413`; malformed JSON -> `400`
- `TRUST_PROXY=true` with `X-Forwarded-Proto: https` -> `short_url` starts with `https://`; invalid `Host` header -> `400`
- `GET /qr.js` -> `200` with `application/javascript` and `X-Content-Type-Options: nosniff`
- Rate limit exceeded -> `429` with `Retry-After`

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/server.test.js`
Expected: FAIL (`Cannot find module '../server.js'`)

- [ ] **Step 3: Implement `server.js`, `Dockerfile`, `.dockerignore`, and `README.md`**

- `server.js`: implement `createApp`, `resolveOrigin` (strict `Host` syntax validation `^[a-zA-Z0-9.-]+(:\d+)?$`), static asset serving (`/`, `/styles.css`, `/app.js`, `/theme.js`, `/qr.js`), `POST /api/links` with 8 KB cap + rate limiting, `GET /healthz`, `GET /:slug` (`302` / `410` / `404` HTML error pages styled with `/theme.js` and `/styles.css` and linking back to `/`), security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Content-Security-Policy: default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:`), and entrypoint `server.listen` with `SIGINT`/`SIGTERM` cleanup.
- `Dockerfile`: `FROM node:24-slim`, `WORKDIR /app`, copy app files, `ENV NODE_ENV=production PORT=3000 DB_PATH=/data/links.db`, `VOLUME ["/data"]`, `EXPOSE 3000`, `CMD ["node", "server.js"]`.
- `.dockerignore` and concise `README.md` documenting local run, `npm test`, env vars, and container persistent-volume deployment.

- [ ] **Step 4: Run tests to verify they pass and commit**

Run: `node --test test/server.test.js`
Expected: PASS (all server integration assertions pass)
Commit: `git add server.js Dockerfile .dockerignore README.md test/server.test.js && git commit -m "feat: add http server and container deployment config"`

---

### Task 5: Sunlit Ceramic Frontend (`theme.js`, `index.html`, `styles.css`, `app.js`) and Full Verification

**Files:**
- Create: `public/theme.js`
- Create: `public/index.html`
- Create: `public/styles.css`
- Create: `public/app.js`
- Test: `test/ui.test.js`

**Interfaces:**
- Consumes: `POST /api/links`, `/qr.js` (`renderQrSvg`)
- Produces: complete Sunlit Ceramic Light/Dark responsive UI + static/live HTML/CSS verification tests

- [ ] **Step 1: Write failing UI contract tests in `test/ui.test.js`**

Write `test/ui.test.js` starting `createApp` with real `public/` and verifying:
- `GET /` returns `200`, contains `<html lang="en">`, `<title>`, skip link `#main`, single `<h1>`, visible `<label for="target-url">`, `<label for="custom-slug">`, `<label for="expires-in">`, theme toggle button with `aria-pressed`, `role="alert"` error container, recent links container, zero em dashes (`—`) in served HTML/JS/CSS, and no zoom-blocking viewport meta.
- `GET /styles.css`, `GET /app.js`, `GET /theme.js`, `GET /qr.js` all return `200` with correct MIME types.
- `public/styles.css` defines both `[data-theme="light"]` and `[data-theme="dark"]` tokens matching the spec's verified hex palette, `cursor: pointer`, `:focus-visible`, `min-height: 44px` on interactive controls, and `@media (prefers-reduced-motion: reduce)`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/ui.test.js`
Expected: FAIL (`GET /` returns `404` or missing `public/index.html`)

- [ ] **Step 3: Implement `public/theme.js`, `public/index.html`, `public/styles.css`, and `public/app.js`**

- `public/theme.js`: synchronous pre-paint check reading `localStorage.getItem('shorten-theme')` or `matchMedia('(prefers-color-scheme: dark)')` and setting `document.documentElement.dataset.theme`.
- `public/index.html`: clean semantic HTML (`<header>`, `<main id="main">`, `<footer>`), editable `Shorten` wordmark (`<!-- Brand wordmark: replace with final product name or logo -->`), working Light/Dark toggle button, single `<h1>` (`Shorten and share any link.`), concise subhead, `<form id="shorten-form">` with visible labels, primary `Shorten link` pill button, custom alias + expiry select options row, `role="alert"` inline error region, result card (clickable short URL, original URL preview, expiry label, `Copy link` button, inline QR SVG wrapper, `Download SVG` button), and Recent links section (`localStorage`, max 8 items, empty state copy).
- `public/styles.css`: exact Sunlit Ceramic Light & Dark verified palette tokens, typography scale (`clamp()`), radius hierarchy (`16px` card, `12px` result, `10px` inputs/rows, `999px` pill primary/copy buttons), single elevated drop shadow on main workbench card, responsive layout (`320px` to `1440px`, zero horizontal overflow), `>= 44px` tap targets, `cursor: pointer` / `cursor: not-allowed`, `:focus-visible` outline, `@media (prefers-reduced-motion: reduce)`.
- `public/app.js`: imports `{ renderQrSvg }` from `/qr.js`; handles theme toggle (`aria-pressed`, persists `localStorage`), client + server validation errors, loading state (`Shortening...`, `disabled`), result rendering + QR SVG insertion + SVG download, clipboard copy with `"Copied"` feedback, and `localStorage` recent-links persistence (max 8, filtering/marking expired links, individual remove button).

- [ ] **Step 4: Run full automated test suite**

Run: `npm test`
Expected: PASS (all unit, DB, QR, server, and UI tests green)

- [ ] **Step 5: Verify live rendered UI (`antislop` R-35 & Delivery Gate)**

Start `node server.js` temporarily on a local port and verify in a real headless browser (or browser subagent / Playwright/Chrome check if installed locally; report exact tools run):
- Zero console/page errors in Light and Dark themes.
- Click through every control: Theme toggle, invalid URL error state, empty/reserved/duplicate slug error state, valid URL + custom alias + expiry -> loading -> result card + QR SVG render, Copy link feedback, Download SVG trigger, Recent links list population + Remove button, and navigating to `/:slug` triggers `302` redirect.
- Check responsive reflow (`1440px`, `768px`, `390px`, `320px`) with zero horizontal overflow (`scrollWidth <= innerWidth`).
- Run `contrast-check.py` if any palette adjustment is made, and audit against every `antislop` Delivery Gate item before committing.

- [ ] **Step 6: Final commit**

Commit: `git add public/ test/ui.test.js && git commit -m "feat: add sunlit ceramic frontend and ui verification"`
