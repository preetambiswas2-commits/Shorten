import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { createAuthManager } from './lib/auth.js';
import {
  claimLinks,
  createLink,
  deleteOwnedLink,
  findLink,
  getTelemetrySnapshot,
  listLinks,
  openDatabase,
  pingDb,
  pruneExpiredLinks,
  recordLinkEvent,
} from './lib/db.js';
import { createRateLimiter } from './lib/rate-limit.js';
import {
  parseExpiry,
  validateCustomSlug,
  validateGmailAddress,
  validateTargetUrl,
} from './lib/validate.js';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY_BYTES = 8192;
const HOST_PATTERN = /^(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(:\d{1,5})?$/;
const SLUG_SAFE_RE = /^[a-zA-Z0-9_-]{3,32}$/;

const STATIC_MIME = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
});

const TELEMETRY_WINDOWS = Object.freeze({
  '1h': 3_600_000,
  '24h': 86_400_000,
  '7d': 604_800_000,
});

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=(), payment=(), usb=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'"
  );
}

function isLoopbackHost(hostHeader) {
  const raw = String(hostHeader || '').trim().toLowerCase();
  if (!raw) return false;
  const hostOnly = raw.startsWith('[')
    ? raw.slice(1, raw.indexOf(']'))
    : raw.replace(/:\d+$/, '');
  return hostOnly === 'localhost' || hostOnly === '127.0.0.1' || hostOnly === '::1';
}

function assertSameOriginMutation(req, res, originInfo) {
  const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (fetchSite === 'cross-site') {
    sendJson(res, 403, { error: 'Cross-site requests are not allowed.' });
    return false;
  }
  const reqOrigin = req.headers.origin;
  if (typeof reqOrigin === 'string' && reqOrigin && reqOrigin !== originInfo.origin) {
    sendJson(res, 403, { error: 'Origin mismatch.' });
    return false;
  }
  return true;
}

function assertJsonContentType(req, res) {
  const ctype = String(req.headers['content-type'] || '');
  if (!/^application\/json\b/i.test(ctype)) {
    sendJson(res, 415, { error: 'Content-Type must be application/json.' });
    return false;
  }
  return true;
}

const BROTLI_DYNAMIC_OPTS = Object.freeze({
  params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
});
const BROTLI_STATIC_OPTS = Object.freeze({
  params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
});

function writeBody(res, status, contentType, cacheControl, body, extraHeaders = {}) {
  applySecurityHeaders(res);
  const raw = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
  const accept = String(res.req?.headers?.['accept-encoding'] || '');
  const isHead = res.req?.method === 'HEAD';
  const headers = {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    Vary: 'Accept-Encoding',
    ...extraHeaders,
  };
  if (raw.length >= 256) {
    if (/\bbr\b/i.test(accept)) {
      const br = zlib.brotliCompressSync(raw, BROTLI_DYNAMIC_OPTS);
      res.writeHead(status, { ...headers, 'Content-Encoding': 'br', 'Content-Length': br.length });
      res.end(isHead ? undefined : br);
      return;
    }
    if (/\bgzip\b/i.test(accept)) {
      const gz = zlib.gzipSync(raw, { level: 4 });
      res.writeHead(status, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': gz.length });
      res.end(isHead ? undefined : gz);
      return;
    }
  }
  res.writeHead(status, { ...headers, 'Content-Length': raw.length });
  res.end(isHead ? undefined : raw);
}

function sendJson(res, status, payload, extraHeaders = {}) {
  writeBody(res, status, 'application/json; charset=utf-8', 'no-store', JSON.stringify(payload), extraHeaders);
}

function sendHtml(res, status, html, extraHeaders = {}) {
  writeBody(res, status, 'text/html; charset=utf-8', 'no-store', html, extraHeaders);
}

function renderStatusPage({ status, title, heading, body }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} | Shorten</title>
  <link rel="stylesheet" href="/styles.css">
  <script src="/theme.js"></script>
</head>
<body>
  <header class="site-header">
    <div class="container header-inner">
      <a href="/" class="wordmark">
        <svg class="brand-glyph" width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path class="glyph-loop-a" d="M9.5 14.5C7 17 3.8 16.6 2.8 14.2C1.9 12 3 9 5.8 7.6L9.4 5.8C11.9 4.5 14.8 5.6 15.6 8" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>
          <path class="glyph-loop-b" d="M14.5 9.5C17 7 20.2 7.4 21.2 9.8C22.1 12 21 15 18.2 16.4L14.6 18.2C12.1 19.5 9.2 18.4 8.4 16" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>
          <circle class="glyph-core" cx="12" cy="12" r="2" fill="currentColor"/>
        </svg>
        <span>Shorten</span>
      </a>
      <nav class="header-actions" aria-label="Main menu">
        <button id="theme-toggle" class="header-control theme-toggle" type="button" aria-label="Switch to light mode" aria-pressed="false">
          <span class="theme-icon-slot" aria-hidden="true"></span>
          <span class="theme-toggle-label">Light</span>
        </button>
      </nav>
    </div>
  </header>
  <main id="main" class="container main-shell">
    <section class="workbench status-card" aria-labelledby="status-heading">
      <p class="status-code">${status === 410 ? 'Link expired' : status >= 400 && status !== 404 ? 'Notice' : 'Link not found'}</p>
      <h1 id="status-heading">${escapeHtml(heading)}</h1>
      <p class="subhead">${escapeHtml(body)}</p>
      <div class="status-actions">
        <a href="/" class="btn-primary status-home-btn">Make a short link</a>
      </div>
    </section>
  </main>
</body>
</html>`;
}

let cachedLanIp = '';
let cachedLanExpiresAt = 0;

/** Discover a phone/LAN-reachable IPv4 address for sharing links instead of localhost. */
export function getLanIPv4(nowMs = Date.now()) {
  if (nowMs < cachedLanExpiresAt && cachedLanIp) return cachedLanIp;
  const ifaces = os.networkInterfaces();
  const preferredOrder = ['en0', 'en1', 'eth0', 'wlan0'];
  const names = [
    ...preferredOrder.filter((n) => Object.hasOwn(ifaces, n)),
    ...Object.keys(ifaces).filter((n) => !preferredOrder.includes(n)),
  ];
  let found = '';
  for (const name of names) {
    for (const net of ifaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal && !net.address.startsWith('169.254.')) {
        found = net.address;
        break;
      }
    }
    if (found) break;
  }
  cachedLanIp = found;
  cachedLanExpiresAt = nowMs + 5_000;
  return found;
}

function resolveShareOrigin(originInfo, { baseUrl = '', preferLanOrigin = false, nowMs = Date.now() } = {}) {
  if (baseUrl || !preferLanOrigin || !isLoopbackHost(originInfo.host)) {
    return originInfo.origin;
  }
  const lanIp = getLanIPv4(nowMs);
  if (!lanIp) return originInfo.origin;
  const portMatch = originInfo.host.match(/:(\d+)$/);
  const portSuffix = portMatch ? `:${portMatch[1]}` : '';
  return `${originInfo.isHttps ? 'https' : 'http'}://${lanIp}${portSuffix}`;
}

/** Resolve the public origin and host for building short URLs safely. */
export function resolveOrigin(req, { baseUrl = '', trustProxy = false } = {}) {
  if (baseUrl) {
    try {
      const parsed = new URL(baseUrl);
      return { ok: true, origin: parsed.origin, host: parsed.host, isHttps: parsed.protocol === 'https:' };
    } catch {
      return { ok: false };
    }
  }

  if (typeof req.headers.host !== 'string') {
    return { ok: false };
  }
  const host = req.headers.host.trim();
  if (!host || !HOST_PATTERN.test(host)) {
    return { ok: false };
  }
  const portMatch = host.match(/:(\d+)$/);
  if (portMatch) {
    const portNum = Number(portMatch[1]);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return { ok: false };
    }
  }

  let proto = 'http';
  if (trustProxy && typeof req.headers['x-forwarded-proto'] === 'string') {
    const candidate = req.headers['x-forwarded-proto'].split(',')[0].trim().toLowerCase();
    if (candidate === 'https' || candidate === 'http') {
      proto = candidate;
    }
  }

  try {
    const parsed = new URL(`${proto}://${host}`);
    return { ok: true, origin: parsed.origin, host: parsed.host, isHttps: proto === 'https' };
  } catch {
    return { ok: false };
  }
}

function getClientIp(req, trustProxy) {
  if (trustProxy && typeof req.headers['x-forwarded-for'] === 'string') {
    const parts = req.headers['x-forwarded-for'].split(',').map((s) => s.trim()).filter(Boolean);
    // Rightmost entry is added by the trusted reverse proxy
    const last = parts.at(-1);
    if (last) return last;
  }
  return req.socket?.remoteAddress || 'unknown';
}

function classifyDeviceKind(req) {
  const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
  if (!ua) return 'Direct';
  if (/curl|wget|httpie|node|python|fetch|bot|crawler/i.test(ua)) return 'Client / API';
  if (/iphone|ipad|android|mobile/i.test(ua)) return 'Mobile';
  if (/mozilla|chrome|safari|firefox|edg/i.test(ua)) return 'Desktop';
  return 'Client / API';
}

function extractReferrerHost(req) {
  const raw = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
  if (!raw) return null;
  try {
    return new URL(raw).host || null;
  } catch {
    return null;
  }
}

function parseSlugsQuery(urlObj) {
  const raw = urlObj.searchParams.get('slugs') || '';
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[a-zA-Z0-9_-]{3,32}$/.test(s))
    .slice(0, 32);
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve) => {
    const chunks = [];
    let total = 0;
    let oversized = false;
    let done = false;

    const finish = (result) => {
      if (done) return;
      done = true;
      resolve(result);
    };

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        oversized = true;
        chunks.length = 0;
        if (total > maxBytes * 8) {
          finish({ ok: false, status: 413, error: 'Request body is too large.' });
          req.destroy();
        }
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (oversized) {
        finish({ ok: false, status: 413, error: 'Request body is too large.' });
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        const data = JSON.parse(raw || '{}');
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          finish({ ok: false, status: 400, error: 'JSON body must be an object.' });
          return;
        }
        finish({ ok: true, data });
      } catch {
        finish({ ok: false, status: 400, error: 'Malformed JSON body.' });
      }
    });

    req.on('error', () => {
      finish({ ok: false, status: 400, error: 'Could not read request body.' });
    });

    req.on('close', () => {
      finish({ ok: false, status: 400, error: 'Request aborted.' });
    });
  });
}

function etagMatches(headerValue, etag) {
  if (typeof headerValue !== 'string' || !headerValue.trim()) return false;
  const trimmed = headerValue.trim();
  if (trimmed === '*') return true;
  const bare = etag.startsWith('W/') ? etag.slice(2) : etag;
  for (const part of trimmed.split(',')) {
    const token = part.trim();
    if (token === etag || token === bare || token === `W/${bare}`) return true;
  }
  return false;
}

function serveFile(req, res, filePath, staticCache) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    sendJson(res, 404, { error: 'Asset not found.' });
    return;
  }
  let entry = staticCache.get(filePath);
  if (!entry || entry.mtimeMs !== stat.mtimeMs || entry.size !== stat.size) {
    const raw = fs.readFileSync(filePath);
    const gz = raw.length >= 256 ? zlib.gzipSync(raw, { level: 9 }) : null;
    const br = raw.length >= 256 ? zlib.brotliCompressSync(raw, BROTLI_STATIC_OPTS) : null;
    const etag = `W/"${stat.size}-${Math.trunc(stat.mtimeMs)}"`;
    entry = { mtimeMs: stat.mtimeMs, size: stat.size, raw, gz, br, etag };
    staticCache.set(filePath, entry);
  }
  applySecurityHeaders(res);
  const ext = path.extname(filePath);
  const headers = {
    'Content-Type': STATIC_MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
    ETag: entry.etag,
    Vary: 'Accept-Encoding',
  };
  if (etagMatches(req.headers['if-none-match'], entry.etag)) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  const accept = String(req.headers['accept-encoding'] || '');
  const isHead = req.method === 'HEAD';
  if (entry.br && /\bbr\b/i.test(accept)) {
    res.writeHead(200, { ...headers, 'Content-Encoding': 'br', 'Content-Length': entry.br.length });
    res.end(isHead ? undefined : entry.br);
    return;
  }
  if (entry.gz && /\bgzip\b/i.test(accept)) {
    res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': entry.gz.length });
    res.end(isHead ? undefined : entry.gz);
    return;
  }
  res.writeHead(200, { ...headers, 'Content-Length': entry.raw.length });
  res.end(isHead ? undefined : entry.raw);
}

/** Create the configured HTTP server, SQLite connection, auth manager, and shutdown helper. */
export function createApp({
  dbPath = process.env.DB_PATH || path.join(ROOT_DIR, 'data', 'links.db'),
  baseUrl = process.env.BASE_URL || '',
  trustProxy = process.env.TRUST_PROXY === 'true',
  allowLocalAuth = process.env.ALLOW_LOCAL_AUTH === 'true',
  preferLanOrigin = false,
  rateLimitMax = 30,
  rateLimitWindowMs = 60_000,
  publicDir = path.join(ROOT_DIR, 'public'),
  now = () => Date.now(),
  sessionSecret = process.env.SESSION_SECRET,
  googleClientId = process.env.GOOGLE_CLIENT_ID,
  googleClientSecret = process.env.GOOGLE_CLIENT_SECRET,
  allowedGmail = process.env.ALLOWED_GMAIL,
} = {}) {
  const db = openDatabase(dbPath);
  const staticCache = new Map();
  const limiter = createRateLimiter({ windowMs: rateLimitWindowMs, maxRequests: rateLimitMax });
  const authLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 15 });
  const apiLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 60 });
  const auth = createAuthManager({
    sessionSecret,
    googleClientId,
    googleClientSecret,
    allowedGmail,
  });

  const staticRoutes = new Map([
    ['/', path.join(publicDir, 'index.html')],
    ['/telemetry', path.join(publicDir, 'telemetry.html')],
    ['/docs', path.join(publicDir, 'docs.html')],
    ['/privacy', path.join(publicDir, 'privacy.html')],
    ['/terms', path.join(publicDir, 'terms.html')],
    ['/styles.css', path.join(publicDir, 'styles.css')],
    ['/theme.js', path.join(publicDir, 'theme.js')],
    ['/app.js', path.join(publicDir, 'app.js')],
    ['/telemetry.js', path.join(publicDir, 'telemetry.js')],
    ['/fluid.js', path.join(publicDir, 'fluid.js')],
    ['/signal-viz.js', path.join(publicDir, 'signal-viz.js')],
    ['/subpage.js', path.join(publicDir, 'subpage.js')],
    ['/qr.js', path.join(ROOT_DIR, 'lib', 'qr.js')],
  ]);

  const pruneTimer = setInterval(() => {
    try {
      pruneExpiredLinks(db, now() - 30 * 86_400_000);
    } catch {
      // ignore background cleanup failures
    }
  }, 3_600_000);
  pruneTimer.unref();

  const server = http.createServer(async (req, res) => {
    try {
      const method = req.method || 'GET';
      const rawTarget = req.url || '/';
      if (!rawTarget.startsWith('/') || rawTarget.startsWith('//')) {
        sendJson(res, 400, { error: 'Malformed request URL.' });
        return;
      }
      let urlObj;
      try {
        urlObj = new URL(rawTarget, 'http://localhost');
      } catch {
        sendJson(res, 400, { error: 'Malformed request URL.' });
        return;
      }
      const pathname = urlObj.pathname;

      if (pathname === '/healthz') {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET, HEAD' });
          return;
        }
        if (!pingDb(db)) {
          sendJson(res, 503, { ok: false });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      if ((method === 'GET' || method === 'HEAD') && pathname === '/robots.txt') {
        applySecurityHeaders(res);
        const body = 'User-agent: *\nAllow: /\n';
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Length': Buffer.byteLength(body),
        });
        res.end(method === 'HEAD' ? undefined : body);
        return;
      }

      if ((method === 'GET' || method === 'HEAD') && pathname === '/favicon.ico') {
        applySecurityHeaders(res);
        res.writeHead(204);
        res.end();
        return;
      }

      if ((method === 'GET' || method === 'HEAD') && staticRoutes.has(pathname)) {
        serveFile(req, res, staticRoutes.get(pathname), staticCache);
        return;
      }

      // ---- Personal Gmail / Google OAuth Account Routes ----
      if (pathname === '/api/me') {
        if (method !== 'GET') {
          sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET' });
          return;
        }
        const currentNow = now();
        const originInfo = resolveOrigin(req, { baseUrl, trustProxy });
        const shareOrigin = originInfo.ok
          ? resolveShareOrigin(originInfo, { baseUrl, preferLanOrigin, nowMs: currentNow })
          : '';
        const user = auth.readSession(req, currentNow);
        sendJson(res, 200, {
          authenticated: Boolean(user),
          oauthConfigured: auth.oauthConfigured,
          shareOrigin,
          user,
        });
        return;
      }

      if (method === 'GET' && pathname === '/auth/google') {
        if (!auth.oauthConfigured) {
          sendJson(res, 503, { error: 'Google OAuth is not configured on this server.' });
          return;
        }
        const originInfo = resolveOrigin(req, { baseUrl, trustProxy });
        if (!originInfo.ok) {
          sendJson(res, 400, { error: 'Invalid Host header.' });
          return;
        }
        const authRate = authLimiter.check(getClientIp(req, trustProxy), now());
        if (!authRate.allowed) {
          sendJson(
            res,
            429,
            { error: 'Too many sign-in attempts. Wait a moment and try again.' },
            { 'Retry-After': String(authRate.retryAfterSeconds) }
          );
          return;
        }
        const { nonce, cookie } = auth.createOAuthStateCookie({
          secure: originInfo.isHttps,
          nowMs: now(),
        });
        const redirectUrl = auth.buildGoogleAuthUrl({
          redirectUri: `${originInfo.origin}/auth/google/callback`,
          state: nonce,
        });
        applySecurityHeaders(res);
        res.writeHead(302, {
          Location: redirectUrl,
          'Set-Cookie': cookie,
          'Cache-Control': 'no-store',
        });
        res.end();
        return;
      }

      if (method === 'GET' && pathname === '/auth/google/callback') {
        if (!auth.oauthConfigured) {
          sendJson(res, 503, { error: 'Google OAuth is not configured on this server.' });
          return;
        }
        const originInfo = resolveOrigin(req, { baseUrl, trustProxy });
        if (!originInfo.ok) {
          sendJson(res, 400, { error: 'Invalid Host header.' });
          return;
        }

        const returnedState = urlObj.searchParams.get('state') || '';
        const code = urlObj.searchParams.get('code') || '';
        const clearState = auth.clearOAuthStateCookie({ secure: originInfo.isHttps });

        if (!code || code.length > 2048 || !auth.verifyOAuthState(req, returnedState, now())) {
          sendHtml(
            res,
            400,
            renderStatusPage({
              status: 400,
              title: 'Sign-in expired',
              heading: 'Google sign-in could not be verified.',
              body: 'The OAuth state token was missing or expired. Return home and try connecting your Gmail again.',
            }),
            { 'Set-Cookie': clearState, 'Referrer-Policy': 'no-referrer' }
          );
          return;
        }

        try {
          const profile = await auth.exchangeGoogleCode({
            code,
            redirectUri: `${originInfo.origin}/auth/google/callback`,
          });
          if (!auth.isEmailAllowed(profile.email)) {
            sendHtml(
              res,
              403,
              renderStatusPage({
                status: 403,
                title: 'Account restricted',
                heading: 'This Gmail account is not authorized.',
                body: 'This deployment restricts sign-in to the owner account.',
              }),
              { 'Set-Cookie': clearState, 'Referrer-Policy': 'no-referrer' }
            );
            return;
          }
          const { cookie } = auth.createSessionCookie(profile, {
            secure: originInfo.isHttps,
            nowMs: now(),
          });
          applySecurityHeaders(res);
          res.writeHead(302, {
            Location: '/',
            'Set-Cookie': [clearState, cookie],
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
          });
          res.end();
          return;
        } catch {
          sendHtml(
            res,
            502,
            renderStatusPage({
              status: 502,
              title: 'Sign-in failed',
              heading: 'Could not complete Google sign-in.',
              body: 'Google token verification failed. Check your OAuth configuration and try again.',
            }),
            { 'Set-Cookie': clearState, 'Referrer-Policy': 'no-referrer' }
          );
          return;
        }
      }

      if (pathname === '/auth/local') {
        if (method !== 'POST') {
          sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'POST' });
          return;
        }
        const originInfo = resolveOrigin(req, { baseUrl, trustProxy });
        if (!originInfo.ok) {
          sendJson(res, 400, { error: 'Invalid Host header.' });
          return;
        }
        if (auth.oauthConfigured) {
          sendJson(res, 403, { error: 'Local sign-in is disabled when Google OAuth is active.' });
          return;
        }
        if (!allowLocalAuth && !isLoopbackHost(originInfo.host)) {
          sendJson(res, 403, { error: 'Local passwordless sign-in is restricted to localhost.' });
          return;
        }
        if (!assertSameOriginMutation(req, res, originInfo)) return;
        if (!assertJsonContentType(req, res)) return;
        const authRate = authLimiter.check(getClientIp(req, trustProxy), now());
        if (!authRate.allowed) {
          sendJson(
            res,
            429,
            { error: 'Too many sign-in attempts. Wait a moment and try again.' },
            { 'Retry-After': String(authRate.retryAfterSeconds) }
          );
          return;
        }
        const bodyResult = await readJsonBody(req);
        if (!bodyResult.ok) {
          sendJson(res, bodyResult.status, { error: bodyResult.error });
          return;
        }
        const emailCheck = validateGmailAddress(bodyResult.data.email);
        if (!emailCheck.ok) {
          sendJson(res, 400, { error: emailCheck.error, field: emailCheck.field });
          return;
        }
        if (!auth.isEmailAllowed(emailCheck.email)) {
          sendJson(res, 403, { error: 'This Gmail address is not allowed on this instance.', field: 'email' });
          return;
        }
        const rawName = typeof bodyResult.data.name === 'string' ? bodyResult.data.name.trim() : '';
        const { payload, cookie } = auth.createSessionCookie(
          {
            email: emailCheck.email,
            name: rawName || emailCheck.email.split('@')[0],
            provider: 'local',
          },
          { secure: originInfo.isHttps, nowMs: now() }
        );
        sendJson(
          res,
          200,
          {
            authenticated: true,
            user: { email: payload.email, name: payload.name, provider: payload.provider },
          },
          { 'Set-Cookie': cookie }
        );
        return;
      }

      if (pathname === '/auth/logout') {
        if (method !== 'POST') {
          sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'POST' });
          return;
        }
        const originInfo = resolveOrigin(req, { baseUrl, trustProxy });
        if (!originInfo.ok) {
          sendJson(res, 400, { error: 'Invalid Host header.' });
          return;
        }
        if (!assertSameOriginMutation(req, res, originInfo)) return;
        sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.clearSessionCookie({ secure: originInfo.isHttps }) });
        return;
      }

      // ---- Links API ----
      if (pathname === '/api/links/claim') {
        if (method !== 'POST') {
          sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'POST' });
          return;
        }
        const originInfo = resolveOrigin(req, { baseUrl, trustProxy });
        if (!originInfo.ok) {
          sendJson(res, 400, { error: 'Invalid Host header.' });
          return;
        }
        if (!assertSameOriginMutation(req, res, originInfo)) return;
        if (!assertJsonContentType(req, res)) return;
        const currentNow = now();
        const rate = apiLimiter.check(getClientIp(req, trustProxy), currentNow);
        if (!rate.allowed) {
          sendJson(
            res,
            429,
            { error: 'Too many requests. Wait a moment and try again.' },
            { 'Retry-After': String(rate.retryAfterSeconds) }
          );
          return;
        }
        const session = auth.readSession(req, currentNow);
        if (!session) {
          sendJson(res, 401, { error: 'Sign in with your Gmail account to claim links.' });
          return;
        }
        const bodyResult = await readJsonBody(req);
        if (!bodyResult.ok) {
          sendJson(res, bodyResult.status, { error: bodyResult.error });
          return;
        }
        const rawSlugs = Array.isArray(bodyResult.data.slugs) ? bodyResult.data.slugs : [];
        const authorizedAnon = new Set(auth.readAnonClaimSlugs(req, currentNow).map((s) => s.toLowerCase()));
        const validSlugs = rawSlugs
          .map((s) => String(s || '').trim())
          .filter((s) => SLUG_SAFE_RE.test(s) && authorizedAnon.has(s.toLowerCase()));
        const claimed = claimLinks(db, validSlugs, session.email);
        sendJson(
          res,
          200,
          { claimed },
          { 'Set-Cookie': auth.clearAnonClaimCookie({ secure: originInfo.isHttps }) }
        );
        return;
      }

      if (pathname === '/api/links') {
        if (method === 'GET') {
          const originInfo = resolveOrigin(req, { baseUrl, trustProxy });
          if (!originInfo.ok) {
            sendJson(res, 400, { error: 'Invalid Host header.' });
            return;
          }
          const currentNow = now();
          const shareOrigin = resolveShareOrigin(originInfo, { baseUrl, preferLanOrigin, nowMs: currentNow });
          const session = auth.readSession(req, currentNow);
          const slugs = parseSlugsQuery(urlObj);
          const anonSet = new Set(auth.readAnonClaimSlugs(req, currentNow).map((s) => s.toLowerCase()));
          const rows = listLinks(db, {
            ownerEmail: session?.email || null,
            slugs,
            limit: 20,
            nowMs: currentNow,
          });
          sendJson(res, 200, {
            authenticated: Boolean(session),
            base_origin: shareOrigin,
            user: session,
            links: rows.map((row) => {
              const base = {
                slug: row.slug,
                short_url: `${shareOrigin}/${row.slug}`,
                target_url: row.target_url,
                created_at: row.created_at,
                expires_at: row.expires_at,
                status: row.status,
              };
              if (session) {
                base.owner_email = row.owner_email;
                base.claimable = !row.owner_email && anonSet.has(row.slug.toLowerCase());
                base.redirects = row.redirects;
                base.last_clicked_at = row.last_clicked_at;
              }
              return base;
            }),
          });
          return;
        }

        if (method !== 'POST') {
          sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET, POST' });
          return;
        }

        const originInfo = resolveOrigin(req, { baseUrl, trustProxy });
        if (!originInfo.ok) {
          sendJson(res, 400, { error: 'Invalid Host header.' });
          return;
        }
        if (!assertSameOriginMutation(req, res, originInfo)) return;
        if (!assertJsonContentType(req, res)) return;

        const currentNow = now();
        const shareOrigin = resolveShareOrigin(originInfo, { baseUrl, preferLanOrigin, nowMs: currentNow });
        const rate = limiter.check(getClientIp(req, trustProxy), currentNow);
        if (!rate.allowed) {
          sendJson(
            res,
            429,
            { error: 'Too many requests. Wait a moment and try again.' },
            { 'Retry-After': String(rate.retryAfterSeconds) }
          );
          return;
        }

        const bodyResult = await readJsonBody(req);
        if (!bodyResult.ok) {
          sendJson(res, bodyResult.status, { error: bodyResult.error });
          return;
        }

        const selfHosts = [originInfo.host];
        const shareHost = new URL(shareOrigin).host;
        if (shareHost.toLowerCase() !== originInfo.host.toLowerCase()) {
          selfHosts.push(shareHost);
        }
        const reqHost = typeof req.headers.host === 'string' ? req.headers.host.trim() : '';
        if (reqHost && reqHost.toLowerCase() !== originInfo.host.toLowerCase()) {
          selfHosts.push(reqHost);
        }
        const urlCheck = validateTargetUrl(bodyResult.data.target_url, {
          selfOrigin: originInfo.origin,
          selfHosts,
        });
        if (!urlCheck.ok) {
          sendJson(res, 400, { error: urlCheck.error, field: urlCheck.field });
          return;
        }

        const slugCheck = validateCustomSlug(bodyResult.data.slug);
        if (!slugCheck.ok) {
          sendJson(res, 400, { error: slugCheck.error, field: slugCheck.field });
          return;
        }

        const expiryCheck = parseExpiry(bodyResult.data.expires_in, currentNow);
        if (!expiryCheck.ok) {
          sendJson(res, 400, { error: expiryCheck.error, field: expiryCheck.field });
          return;
        }

        const session = auth.readSession(req, currentNow);
        const created = createLink(db, {
          targetUrl: urlCheck.url,
          customSlug: slugCheck.slug,
          expiresAt: expiryCheck.expiresAt,
          nowMs: currentNow,
          ownerEmail: session?.email || null,
        });

        if (!created.ok) {
          if (created.reason === 'conflict') {
            sendJson(res, 409, {
              error: 'This custom alias is already in use. Pick another one.',
              field: 'slug',
            });
            return;
          }
          sendJson(res, 503, { error: 'Could not allocate a short slug. Try again.' });
          return;
        }

        const extraHeaders = {};
        if (!session) {
          extraHeaders['Set-Cookie'] = auth.appendAnonClaimCookie(req, created.link.slug, {
            secure: originInfo.isHttps,
            nowMs: currentNow,
          });
        }

        sendJson(
          res,
          201,
          {
            slug: created.link.slug,
            short_url: `${shareOrigin}/${created.link.slug}`,
            target_url: created.link.target_url,
            created_at: created.link.created_at,
            expires_at: created.link.expires_at,
            owner_email: created.link.owner_email,
            ...(session ? { redirects: 0 } : {}),
          },
          extraHeaders
        );
        return;
      }

      if (pathname.startsWith('/api/links/') && pathname.length > '/api/links/'.length) {
        if (method !== 'DELETE') {
          sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'DELETE' });
          return;
        }
        const originInfo = resolveOrigin(req, { baseUrl, trustProxy });
        if (!originInfo.ok) {
          sendJson(res, 400, { error: 'Invalid Host header.' });
          return;
        }
        if (!assertSameOriginMutation(req, res, originInfo)) return;
        const currentNow = now();
        const rate = apiLimiter.check(getClientIp(req, trustProxy), currentNow);
        if (!rate.allowed) {
          sendJson(
            res,
            429,
            { error: 'Too many requests. Wait a moment and try again.' },
            { 'Retry-After': String(rate.retryAfterSeconds) }
          );
          return;
        }
        const session = auth.readSession(req, currentNow);
        if (!session) {
          sendJson(res, 401, { error: 'Sign in with your Gmail account to delete saved links.' });
          return;
        }
        let slug;
        try {
          slug = decodeURIComponent(pathname.slice('/api/links/'.length));
        } catch {
          sendJson(res, 400, { error: 'Invalid link identifier.' });
          return;
        }
        if (!SLUG_SAFE_RE.test(slug)) {
          sendJson(res, 400, { error: 'Invalid link identifier.' });
          return;
        }
        const deleted = deleteOwnedLink(db, slug, session.email);
        if (!deleted) {
          sendJson(res, 404, { error: 'Link not found for this account.' });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      // ---- Telemetry API ----
      if (pathname === '/api/telemetry') {
        if (method !== 'GET') {
          sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET' });
          return;
        }
        const originInfo = resolveOrigin(req, { baseUrl, trustProxy });
        if (!originInfo.ok) {
          sendJson(res, 400, { error: 'Invalid Host header.' });
          return;
        }
        const currentNow = now();
        const rate = apiLimiter.check(getClientIp(req, trustProxy), currentNow);
        if (!rate.allowed) {
          sendJson(
            res,
            429,
            { error: 'Too many requests. Wait a moment and try again.' },
            { 'Retry-After': String(rate.retryAfterSeconds) }
          );
          return;
        }
        const session = auth.readSession(req, currentNow);
        if (!session) {
          sendJson(res, 401, {
            authenticated: false,
            oauthConfigured: auth.oauthConfigured,
            user: null,
            error: 'Sign in with Gmail to view Link Stats.',
            summary: {
              totalLinks: 0,
              activeLinks: 0,
              expiredLinks: 0,
              totalRedirects: 0,
              totalCreates: 0,
              eventsInWindow: 0,
            },
            timeline: [],
            links: [],
            devices: [],
            slugDevices: [],
            referrers: [],
            recentEvents: [],
          });
          return;
        }
        const windowKey = urlObj.searchParams.get('window') || '24h';
        const windowMs = TELEMETRY_WINDOWS[windowKey] || TELEMETRY_WINDOWS['24h'];

        const snapshot = getTelemetrySnapshot(db, {
          ownerEmail: session.email,
          slugs: [],
          windowMs,
          nowMs: currentNow,
        });

        const shareOrigin = resolveShareOrigin(originInfo, { baseUrl, preferLanOrigin, nowMs: currentNow });
        sendJson(res, 200, {
          authenticated: Boolean(session),
          oauthConfigured: auth.oauthConfigured,
          base_origin: shareOrigin,
          user: session,
          window: Object.hasOwn(TELEMETRY_WINDOWS, windowKey) ? windowKey : '24h',
          ...snapshot,
          links: snapshot.links.map((item) => ({
            ...item,
            short_url: `${shareOrigin}/${item.slug}`,
          })),
        });
        return;
      }

      // ---- Redirect / Short Slug Handler ----
      if ((method === 'GET' || method === 'HEAD') && pathname.length > 1 && !pathname.slice(1).includes('/')) {
        let slug;
        try {
          slug = decodeURIComponent(pathname.slice(1));
        } catch {
          slug = '';
        }

        const currentNow = now();
        const lookup = SLUG_SAFE_RE.test(slug) ? findLink(db, slug, currentNow) : { status: 'missing' };
        if (lookup.status === 'active') {
          if (method === 'GET') {
            recordLinkEvent(db, {
              slug: lookup.link.slug,
              occurredAt: currentNow,
              eventType: 'redirect',
              referrerHost: extractReferrerHost(req),
              deviceKind: classifyDeviceKind(req),
            });
          }
          applySecurityHeaders(res);
          res.writeHead(302, {
            Location: lookup.link.target_url,
            'Cache-Control': 'no-store',
          });
          res.end();
          return;
        }

        if (lookup.status === 'expired') {
          if (method === 'GET') {
            recordLinkEvent(db, {
              slug: lookup.link.slug,
              occurredAt: currentNow,
              eventType: 'expired',
              referrerHost: extractReferrerHost(req),
              deviceKind: classifyDeviceKind(req),
            });
          }
          sendHtml(
            res,
            410,
            renderStatusPage({
              status: 410,
              title: 'Link expired',
              heading: 'This short link has expired.',
              body: 'The person who created this link set it to stop working after a chosen amount of time.',
            })
          );
          return;
        }

        sendHtml(
          res,
          404,
          renderStatusPage({
            status: 404,
            title: 'Link not found',
            heading: 'We could not find that short link.',
            body: 'Check the spelling of the link, or head back home to create a new one.',
          })
        );
        return;
      }

      sendJson(res, 404, { error: 'Not found.' });
    } catch {
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'Internal server error.' });
      }
    }
  });

  server.requestTimeout = 10_000;
  server.headersTimeout = 5_000;
  server.keepAliveTimeout = 5_000;

  function close() {
    clearInterval(pruneTimer);
    return new Promise((resolve) => {
      server.close(() => {
        try {
          db.close();
        } catch {
          // ignore if already closed
        }
        resolve();
      });
    });
  }

  return { server, db, close };
}

const isEntrypoint =
  process.argv[1] &&
  pathToFileURL(fs.realpathSync(process.argv[1])).href === import.meta.url;

if (isEntrypoint) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const app = createApp({ preferLanOrigin: process.env.PREFER_LAN_ORIGIN !== 'false' });

  app.server.listen(port, host, () => {
    const lanIp = getLanIPv4();
    const lanNote = lanIp && !process.env.BASE_URL ? ` (phone/LAN QR origin: http://${lanIp}:${port})` : '';
    console.log(`Shorten listening on http://${host}:${port}${lanNote}`);
  });

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
