import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createLink, findLink, openDatabase, pingDb } from './lib/db.js';
import { createRateLimiter } from './lib/rate-limit.js';
import { parseExpiry, validateCustomSlug, validateTargetUrl } from './lib/validate.js';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY_BYTES = 8192;
const HOST_PATTERN = /^(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(:\d{1,5})?$/;

const STATIC_MIME = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
});

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:"
  );
}

function sendJson(res, status, payload, extraHeaders = {}) {
  applySecurityHeaders(res);
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function renderStatusPage({ status, title, heading, body }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} | Shorten</title>
  <script src="/theme.js"></script>
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <header class="site-header">
    <div class="container header-inner">
      <a href="/" class="wordmark">Shorten</a>
    </div>
  </header>
  <main id="main" class="container main-shell">
    <section class="workbench status-card" aria-labelledby="status-heading">
      <p class="status-code">HTTP ${status}</p>
      <h1 id="status-heading">${heading}</h1>
      <p class="subhead">${body}</p>
      <div class="status-actions">
        <a href="/" class="btn-primary">Create a short link</a>
      </div>
    </section>
  </main>
</body>
</html>`;
}

/** Resolve the public origin and host for building short URLs safely. */
export function resolveOrigin(req, { baseUrl = '', trustProxy = false } = {}) {
  if (baseUrl) {
    try {
      const parsed = new URL(baseUrl);
      return { ok: true, origin: parsed.origin, host: parsed.host };
    } catch {
      return { ok: false };
    }
  }

  const host = typeof req.headers.host === 'string' ? req.headers.host.trim() : '';
  if (!host || !HOST_PATTERN.test(host)) {
    return { ok: false };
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
    return { ok: true, origin: parsed.origin, host: parsed.host };
  } catch {
    return { ok: false };
  }
}

function getClientIp(req, trustProxy) {
  if (trustProxy && typeof req.headers['x-forwarded-for'] === 'string') {
    const first = req.headers['x-forwarded-for'].split(',')[0].trim();
    if (first) return first;
  }
  return req.socket?.remoteAddress || 'unknown';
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
  });
}

function serveFile(res, filePath) {
  let content;
  try {
    content = fs.readFileSync(filePath);
  } catch {
    sendJson(res, 404, { error: 'Asset not found.' });
    return;
  }
  applySecurityHeaders(res);
  const ext = path.extname(filePath);
  res.writeHead(200, {
    'Content-Type': STATIC_MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
  });
  res.end(content);
}

/** Create the configured HTTP server, SQLite connection, and shutdown helper. */
export function createApp({
  dbPath = process.env.DB_PATH || path.join(ROOT_DIR, 'data', 'links.db'),
  baseUrl = process.env.BASE_URL || '',
  trustProxy = process.env.TRUST_PROXY === 'true',
  rateLimitMax = 30,
  rateLimitWindowMs = 60_000,
  publicDir = path.join(ROOT_DIR, 'public'),
  now = () => Date.now(),
} = {}) {
  const db = openDatabase(dbPath);
  const limiter = createRateLimiter({ windowMs: rateLimitWindowMs, maxRequests: rateLimitMax });

  const staticRoutes = new Map([
    ['/', path.join(publicDir, 'index.html')],
    ['/styles.css', path.join(publicDir, 'styles.css')],
    ['/app.js', path.join(publicDir, 'app.js')],
    ['/theme.js', path.join(publicDir, 'theme.js')],
    ['/qr.js', path.join(ROOT_DIR, 'lib', 'qr.js')],
  ]);

  const server = http.createServer(async (req, res) => {
    const method = req.method || 'GET';
    let urlObj;
    try {
      urlObj = new URL(req.url || '/', 'http://localhost');
    } catch {
      sendJson(res, 400, { error: 'Malformed request URL.' });
      return;
    }
    const pathname = urlObj.pathname;

    if (method === 'GET' && pathname === '/healthz') {
      if (!pingDb(db)) {
        sendJson(res, 503, { ok: false });
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === 'GET' && pathname === '/robots.txt') {
      applySecurityHeaders(res);
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('User-agent: *\nAllow: /\n');
      return;
    }

    if (method === 'GET' && pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }

    if ((method === 'GET' || method === 'HEAD') && staticRoutes.has(pathname)) {
      serveFile(res, staticRoutes.get(pathname));
      return;
    }

    if (pathname === '/api/links') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'POST' });
        return;
      }

      const originInfo = resolveOrigin(req, { baseUrl, trustProxy });
      if (!originInfo.ok) {
        sendJson(res, 400, { error: 'Invalid Host header.' });
        return;
      }

      const currentNow = now();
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

      const urlCheck = validateTargetUrl(bodyResult.data.target_url, {
        selfOrigin: originInfo.origin,
        selfHost: originInfo.host,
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

      const created = createLink(db, {
        targetUrl: urlCheck.url,
        customSlug: slugCheck.slug,
        expiresAt: expiryCheck.expiresAt,
        nowMs: currentNow,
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

      sendJson(res, 201, {
        slug: created.link.slug,
        short_url: `${originInfo.origin}/${created.link.slug}`,
        target_url: created.link.target_url,
        created_at: created.link.created_at,
        expires_at: created.link.expires_at,
      });
      return;
    }

    if (method === 'GET' && pathname.length > 1 && !pathname.slice(1).includes('/')) {
      let slug;
      try {
        slug = decodeURIComponent(pathname.slice(1));
      } catch {
        slug = '';
      }

      const lookup = slug ? findLink(db, slug, now()) : { status: 'missing' };
      if (lookup.status === 'active') {
        res.writeHead(302, {
          Location: lookup.link.target_url,
          'Cache-Control': 'no-store',
        });
        res.end();
        return;
      }

      applySecurityHeaders(res);
      if (lookup.status === 'expired') {
        res.writeHead(410, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(
          renderStatusPage({
            status: 410,
            title: 'Link expired',
            heading: 'This short link has expired.',
            body: 'The creator set an expiration window for this link, so it no longer redirects.',
          })
        );
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(
        renderStatusPage({
          status: 404,
          title: 'Link not found',
          heading: 'No link lives at this address.',
          body: 'Check the short code for typos, or shorten a new URL from the home page.',
        })
      );
      return;
    }

    sendJson(res, 404, { error: 'Not found.' });
  });

  function close() {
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
  const app = createApp();

  app.server.listen(port, host, () => {
    console.log(`Shorten listening on http://${host}:${port}`);
  });

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
