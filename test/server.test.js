import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createApp, getLanIPv4 } from '../server.js';
import { createAuthManager, parseCookies } from '../lib/auth.js';

function startTempServer(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shorten-srv-'));
  const publicDir = path.join(dir, 'public');
  fs.mkdirSync(publicDir, { recursive: true });
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><html lang="en"><body>ok</body></html>');
  fs.writeFileSync(path.join(publicDir, 'styles.css'), `body{margin:0}\n/* ${'x'.repeat(300)} */`);
  fs.writeFileSync(path.join(publicDir, 'app.js'), 'console.log(1);');

  const app = createApp({
    dbPath: ':memory:',
    publicDir,
    ...opts,
  });

  return new Promise((resolve) => {
    app.server.listen(0, '127.0.0.1', () => {
      const { port } = app.server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        port,
        async teardown() {
          await app.close();
          fs.rmSync(dir, { recursive: true, force: true });
        },
      });
    });
  });
}

test('healthz, static assets, and /qr.js serve with security headers', async () => {
  const srv = await startTempServer();
  try {
    const health = await fetch(`${srv.baseUrl}/healthz`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true });

    const qrRes = await fetch(`${srv.baseUrl}/qr.js`);
    assert.equal(qrRes.status, 200);
    assert.match(qrRes.headers.get('content-type') || '', /application\/javascript/);
    assert.equal(qrRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(await qrRes.text(), /export function renderQrSvg/);

    const gzRes = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: srv.port,
          path: '/styles.css',
          method: 'GET',
          headers: { 'Accept-Encoding': 'gzip' },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ headers: res.headers, bytes: Buffer.concat(chunks).length }));
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(gzRes.headers['content-encoding'], 'gzip');
    assert.ok(gzRes.bytes < 150, 'gzip should compress repetitive CSS well under raw byte length');
  } finally {
    await srv.teardown();
  }
});

test('POST /api/links creates short URL, GET /:slug redirects 302, and handles 409/410/404/self-loop', async () => {
  let fakeNow = 10_000;
  const srv = await startTempServer({ now: () => fakeNow });
  try {
    const createRes = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        target_url: 'https://example.org/docs?v=1',
        slug: 'my-docs',
        expires_in: '24h',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.slug, 'my-docs');
    assert.equal(created.short_url, `${srv.baseUrl}/my-docs`);
    assert.equal(created.expires_at, 10_000 + 86_400_000);

    const redirectRes = await fetch(`${srv.baseUrl}/my-docs`, { redirect: 'manual' });
    assert.equal(redirectRes.status, 302);
    assert.equal(redirectRes.headers.get('location'), 'https://example.org/docs?v=1');
    assert.equal(redirectRes.headers.get('cache-control'), 'no-store');

    const dupRes = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target_url: 'https://example.org/other', slug: 'MY-DOCS' }),
    });
    assert.equal(dupRes.status, 409);

    const selfRes = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target_url: `${srv.baseUrl}/my-docs` }),
    });
    assert.equal(selfRes.status, 400);
    const selfJson = await selfRes.json();
    assert.equal(selfJson.field, 'target_url');

    fakeNow = 10_000 + 86_400_001;
    const expiredRes = await fetch(`${srv.baseUrl}/my-docs`);
    assert.equal(expiredRes.status, 410);
    assert.match(expiredRes.headers.get('content-type') || '', /text\/html/);

    const missingRes = await fetch(`${srv.baseUrl}/does-not-exist`);
    assert.equal(missingRes.status, 404);
    assert.match(missingRes.headers.get('content-type') || '', /text\/html/);
  } finally {
    await srv.teardown();
  }
});

test('POST /api/links handles oversized payload, malformed JSON, proxy headers, bad Host, and rate limits', async () => {
  const srv = await startTempServer({ trustProxy: true, rateLimitMax: 2, rateLimitWindowMs: 60_000 });
  try {
    const oversized = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target_url: 'https://example.com/' + 'a'.repeat(9000) }),
    });
    assert.equal(oversized.status, 413);

    const malformed = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{bad json',
    });
    assert.equal(malformed.status, 400);

    const proxied = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-proto': 'https',
        'x-forwarded-for': '203.0.113.5',
      },
      body: JSON.stringify({ target_url: 'https://example.com/1' }),
    });
    assert.equal(proxied.status, 201);
    const proxiedData = await proxied.json();
    assert.match(proxiedData.short_url, /^https:\/\//);

    const badHostStatus = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: srv.port,
          path: '/api/links',
          method: 'POST',
          headers: {
            host: 'evil.com/path',
            'content-type': 'application/json',
            'content-length': '2',
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        }
      );
      req.on('error', reject);
      req.write('{}');
      req.end();
    });
    assert.equal(badHostStatus, 400);

    // Second allowed hit for a distinct client IP, then third fails with 429
    const hit2 = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.5' },
      body: JSON.stringify({ target_url: 'https://example.com/2' }),
    });
    assert.equal(hit2.status, 201);

    const hit3 = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.5' },
      body: JSON.stringify({ target_url: 'https://example.com/3' }),
    });
    assert.equal(hit3.status, 429);
    assert.ok(Number(hit3.headers.get('retry-after')) >= 1);

    // Spoofing leftmost X-Forwarded-For must not bypass rightmost proxy IP rate limit
    const spoofed = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.99, 203.0.113.5' },
      body: JSON.stringify({ target_url: 'https://example.com/spoof' }),
    });
    assert.equal(spoofed.status, 429);
  } finally {
    await srv.teardown();
  }
});

test('unicode target_url redirects safely without crashing and BASE_URL also blocks request Host self-loops', async () => {
  const srv = await startTempServer({ baseUrl: 'https://sho.rt' });
  try {
    const uniCreate = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target_url: 'https://example.com/🚀?q=東京', slug: 'uni' }),
    });
    assert.equal(uniCreate.status, 201);
    const uniRedirect = await fetch(`${srv.baseUrl}/uni`, { redirect: 'manual' });
    assert.equal(uniRedirect.status, 302);
    assert.equal(uniRedirect.headers.get('location'), 'https://example.com/%F0%9F%9A%80?q=%E6%9D%B1%E4%BA%AC');

    const altSelf = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target_url: `${srv.baseUrl}/uni` }),
    });
    assert.equal(altSelf.status, 400);
    assert.equal((await altSelf.json()).field, 'target_url');

    // Aborted request body must not crash or hang the server
    await new Promise((resolve) => {
      const req = http.request({
        host: '127.0.0.1',
        port: srv.port,
        path: '/api/links',
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': '500' },
      });
      req.on('error', () => resolve());
      req.write('{"target_url":');
      req.destroy();
      setTimeout(resolve, 40);
    });
    const okAfterAbort = await fetch(`${srv.baseUrl}/healthz`);
    assert.equal(okAfterAbort.status, 200);
  } finally {
    await srv.teardown();
  }
});

test('personal Gmail local auth cookie, scoped links, redirect telemetry, deletion, and Google OAuth gate work end-to-end', async () => {
  const srv = await startTempServer({ sessionSecret: 'test-secret-0123456789' });
  try {
    const meBefore = await fetch(`${srv.baseUrl}/api/me`);
    assert.equal(meBefore.status, 200);
    const meJson = await meBefore.json();
    assert.equal(meJson.authenticated, false);
    assert.equal(meJson.oauthConfigured, false);

    // Local personal Gmail login sets HttpOnly HMAC session cookie
    const loginRes = await fetch(`${srv.baseUrl}/auth/local`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'Owner@Gmail.com' }),
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get('set-cookie') || '';
    assert.match(setCookie, /shorten_session=/);
    assert.match(setCookie, /HttpOnly/i);
    const cookieHeader = setCookie.split(';')[0];

    const meAfter = await fetch(`${srv.baseUrl}/api/me`, { headers: { cookie: cookieHeader } });
    assert.equal((await meAfter.json()).user.email, 'owner@gmail.com');

    // Link created with session belongs to personal Gmail account
    const createRes = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieHeader },
      body: JSON.stringify({ target_url: 'https://example.com/metric', slug: 'metric-1' }),
    });
    assert.equal(createRes.status, 201);
    assert.equal((await createRes.json()).owner_email, 'owner@gmail.com');

    // Following redirect records real click telemetry for the owner
    const redir = await fetch(`${srv.baseUrl}/metric-1`, {
      redirect: 'manual',
      headers: { 'user-agent': 'Mozilla/5.0 Chrome/120', referer: 'https://mail.google.com/mail/u/0/' },
    });
    assert.equal(redir.status, 302);

    // Unauthenticated users cannot read telemetry endpoints or click stats
    const anonLinks = await fetch(`${srv.baseUrl}/api/links?slugs=metric-1`);
    assert.equal(anonLinks.status, 200);
    const anonLinksJson = await anonLinks.json();
    assert.equal(anonLinksJson.authenticated, false);
    assert.equal(anonLinksJson.links[0]?.redirects, undefined);

    const anonTelemetry = await fetch(`${srv.baseUrl}/api/telemetry?window=24h`);
    assert.equal(anonTelemetry.status, 401);
    assert.equal((await anonTelemetry.json()).summary.totalLinks, 0);

    // Owner sees real redirect count, device class, referrer host, and 24 buckets
    const ownerTelemetry = await fetch(`${srv.baseUrl}/api/telemetry?window=24h`, {
      headers: { cookie: cookieHeader },
    });
    const tJson = await ownerTelemetry.json();
    assert.equal(tJson.summary.totalLinks, 1);
    assert.equal(tJson.summary.totalRedirects, 1);
    assert.equal(tJson.timeline.length, 24);
    assert.equal(tJson.devices[0].label, 'Desktop');
    assert.deepEqual(tJson.slugDevices[0], { slug: 'metric-1', device_kind: 'Desktop', count: 1 });
    assert.equal(tJson.referrers[0].host, 'mail.google.com');

    // Unauthenticated DELETE fails 401; authenticated DELETE deletes link cleanly
    assert.equal((await fetch(`${srv.baseUrl}/api/links/metric-1`, { method: 'DELETE' })).status, 401);
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/links/metric-1`, { method: 'DELETE', headers: { cookie: cookieHeader } })).status,
      200
    );
    assert.equal((await fetch(`${srv.baseUrl}/metric-1`)).status, 404);
  } finally {
    await srv.teardown();
  }
});

test('when Google OAuth credentials are configured, /auth/google redirects to Google and /auth/local is locked', async () => {
  const srv = await startTempServer({
    googleClientId: 'demo-client-id',
    googleClientSecret: 'demo-client-secret',
    sessionSecret: 'test-secret-0123456789',
  });
  try {
    const authRes = await fetch(`${srv.baseUrl}/auth/google`, { redirect: 'manual' });
    assert.equal(authRes.status, 302);
    const loc = authRes.headers.get('location') || '';
    assert.match(loc, /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth/);
    assert.match(loc, /client_id=demo-client-id/);
    assert.match(authRes.headers.get('set-cookie') || '', /shorten_oauth_state=/);

    const localBlocked = await fetch(`${srv.baseUrl}/auth/local`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner@gmail.com' }),
    });
    assert.equal(localBlocked.status, 403);

    const badCb = await fetch(`${srv.baseUrl}/auth/google/callback?state=wrong&code=abc`);
    assert.equal(badCb.status, 400);
  } finally {
    await srv.teardown();
  }
});

test('security hardening enforces CSRF/Content-Type, ETag 304, cookie safety, anon claim proof, and non-loopback local auth lock', async () => {
  // 1. Cookie prototype pollution protection & token expiry requirement
  const parsed = parseCookies('__proto__=polluted; constructor=evil; safe=ok');
  assert.equal(Object.getPrototypeOf(parsed), null);
  assert.equal(parsed.safe, 'ok');
  assert.equal(parsed.polluted, undefined);

  const authMgr = createAuthManager({ sessionSecret: 's'.repeat(32), allowedGmail: 'vip@gmail.com' });
  const { cookie } = authMgr.createSessionCookie({ email: 'vip@gmail.com', name: 'VIP' });
  assert.equal(authMgr.readSession({ headers: { cookie: cookie.split(';')[0] } }).email, 'vip@gmail.com');

  const revokedAuthMgr = createAuthManager({ sessionSecret: 's'.repeat(32), allowedGmail: 'other@gmail.com' });
  assert.equal(revokedAuthMgr.readSession({ headers: { cookie: cookie.split(';')[0] } }), null);

  // 2. Non-loopback host blocks passwordless /auth/local unless ALLOW_LOCAL_AUTH=true
  const prodSrv = await startTempServer({ baseUrl: 'https://short.example.com', sessionSecret: 'sec-1234567890' });
  try {
    const blockedLocal = await fetch(`${prodSrv.baseUrl}/auth/local`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'attacker@gmail.com' }),
    });
    assert.equal(blockedLocal.status, 403);
  } finally {
    await prodSrv.teardown();
  }

  // 3. CSRF Origin/Sec-Fetch-Site/Content-Type checks + ETag 304 + signed anon claim hijack prevention
  const srv = await startTempServer({ sessionSecret: 'test-secret-0123456789' });
  try {
    const css1 = await fetch(`${srv.baseUrl}/styles.css`);
    assert.equal(css1.status, 200);
    assert.match(css1.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
    assert.equal(css1.headers.get('cross-origin-opener-policy'), 'same-origin');
    const etag = css1.headers.get('etag');
    assert.ok(etag);
    const css304 = await fetch(`${srv.baseUrl}/styles.css`, { headers: { 'if-none-match': etag } });
    assert.equal(css304.status, 304);

    // Cross-site Origin & Sec-Fetch-Site rejected 403; wrong Content-Type rejected 415
    const crossSiteRes = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
      body: JSON.stringify({ target_url: 'https://example.org/x' }),
    });
    assert.equal(crossSiteRes.status, 403);

    const badOriginRes = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ target_url: 'https://example.org/x' }),
    });
    assert.equal(badOriginRes.status, 403);

    const textFormRes = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: '{"target_url":"https://example.org/x"}',
    });
    assert.equal(textFormRes.status, 415);

    // Anonymous link creation issues signed shorten_anon cookie; stranger without it cannot claim
    const anonCreate = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target_url: 'https://example.org/pub', slug: 'pub-slug' }),
    });
    assert.equal(anonCreate.status, 201);
    const anonCookie = (anonCreate.headers.get('set-cookie') || '').split(';')[0];
    assert.match(anonCookie, /^shorten_anon=/);

    // Attacker logs in without anon cookie -> cannot hijack pub-slug
    const attackerLogin = await fetch(`${srv.baseUrl}/auth/local`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'attacker@gmail.com' }),
    });
    const attackerCookie = (attackerLogin.headers.get('set-cookie') || '').split(';')[0];
    const hijackClaim = await fetch(`${srv.baseUrl}/api/links/claim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: attackerCookie },
      body: JSON.stringify({ slugs: ['pub-slug'] }),
    });
    assert.equal(hijackClaim.status, 200);
    assert.equal((await hijackClaim.json()).claimed, 0);

    // Legitimate browser carrying shorten_anon + session cookie CAN claim pub-slug
    const legitClaim = await fetch(`${srv.baseUrl}/api/links/claim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `${attackerCookie}; ${anonCookie}` },
      body: JSON.stringify({ slugs: ['pub-slug'] }),
    });
    assert.equal(legitClaim.status, 200);
    assert.equal((await legitClaim.json()).claimed, 1);
  } finally {
    await srv.teardown();
  }
});

test('HTTP compression (br/gzip), HEAD requests, conditional ETag variants, method 405s, and malformed requests', async () => {
  const srv = await startTempServer({ sessionSecret: 'edge-case-secret-0123456789', allowedGmail: 'a@gmail.com, b@gmail.com' });
  try {
    // 1. Brotli preferred over gzip on static assets and decompresses accurately
    const brRes = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: srv.port,
          path: '/styles.css',
          method: 'GET',
          headers: { 'Accept-Encoding': 'gzip, br' },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw: Buffer.concat(chunks) }));
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(brRes.status, 200);
    assert.equal(brRes.headers['content-encoding'], 'br');
    const decompressed = zlib.brotliDecompressSync(brRes.raw).toString('utf8');
    assert.match(decompressed, /body\{margin:0\}/);

    // 2. Comma-separated and wildcard If-None-Match return 304 without body
    const etag = brRes.headers.etag;
    const multi304 = await fetch(`${srv.baseUrl}/styles.css`, {
      headers: { 'if-none-match': `"stale", ${etag}` },
    });
    assert.equal(multi304.status, 304);
    const wild304 = await fetch(`${srv.baseUrl}/styles.css`, {
      headers: { 'if-none-match': '*' },
    });
    assert.equal(wild304.status, 304);

    // 3. HEAD requests on /healthz, /robots.txt, /styles.css, and /:slug work without inflating clicks
    const ownerRes = await fetch(`${srv.baseUrl}/auth/local`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'b@gmail.com' }),
    });
    assert.equal(ownerRes.status, 200);
    const cookie = (ownerRes.headers.get('set-cookie') || '').split(';')[0];

    await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ target_url: 'https://example.com/head-check', slug: 'head-ok' }),
    });

    const headHealth = await fetch(`${srv.baseUrl}/healthz`, { method: 'HEAD' });
    assert.equal(headHealth.status, 200);
    assert.equal(await headHealth.text(), '');

    const headSlug = await fetch(`${srv.baseUrl}/head-ok`, { method: 'HEAD', redirect: 'manual' });
    assert.equal(headSlug.status, 302);
    assert.equal(headSlug.headers.get('location'), 'https://example.com/head-check');
    assert.equal(await headSlug.text(), '');

    const statsAfterHead = await (await fetch(`${srv.baseUrl}/api/telemetry`, { headers: { cookie } })).json();
    assert.equal(statsAfterHead.summary.totalRedirects, 0);

    // 4. Protocol-relative path & malformed percent-encoding & JSON array rejected cleanly
    const dblSlashStatus = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: srv.port, path: '//evil.com/healthz', method: 'GET' }, (r) => {
        r.resume();
        resolve(r.statusCode);
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(dblSlashStatus, 400);

    const badPct = await fetch(`${srv.baseUrl}/%E0%A4%A`);
    assert.equal(badPct.status, 404);

    const arrBody = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '[]',
    });
    assert.equal(arrBody.status, 400);

    // 5. Method 405 enforcement & Allow headers + tampered session rejection
    const m405 = await fetch(`${srv.baseUrl}/healthz`, { method: 'POST' });
    assert.equal(m405.status, 405);
    assert.equal(m405.headers.get('allow'), 'GET, HEAD');

    const badTamper = await fetch(`${srv.baseUrl}/api/telemetry`, {
      headers: { cookie: `${cookie}tamper` },
    });
    assert.equal(badTamper.status, 401);
  } finally {
    await srv.teardown();
  }
});

test('concurrent slug creation race and 200 parallel redirects execute cleanly without errors', async () => {
  const srv = await startTempServer({
    rateLimitMax: 500,
    sessionSecret: 'conc-secret-0123456789',
  });
  try {
    const login = await fetch(`${srv.baseUrl}/auth/local`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'bench@gmail.com' }),
    });
    const cookie = (login.headers.get('set-cookie') || '').split(';')[0];

    // 50 simultaneous writers racing for the same custom slug -> strictly 1 wins (201), 49 conflict (409)
    const races = await Promise.all(
      Array.from({ length: 50 }, () =>
        fetch(`${srv.baseUrl}/api/links`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ target_url: 'https://example.org/race', slug: 'race-slug' }),
        })
      )
    );
    const statuses = races.map((r) => r.status);
    assert.equal(statuses.filter((s) => s === 201).length, 1);
    assert.equal(statuses.filter((s) => s === 409).length, 49);

    // 200 concurrent redirects hit cache + WAL DB cleanly with exact event tracking
    const clicks = await Promise.all(
      Array.from({ length: 200 }, (_, idx) =>
        fetch(`${srv.baseUrl}/race-slug`, {
          redirect: 'manual',
          headers: {
            'user-agent': idx % 2 === 0 ? 'Mozilla/5.0 Chrome/120' : 'iPhone Mobile',
            referer: 'https://mail.google.com/',
          },
        })
      )
    );
    assert.equal(clicks.every((r) => r.status === 302), true);

    const snap = await (await fetch(`${srv.baseUrl}/api/telemetry`, { headers: { cookie } })).json();
    assert.equal(snap.summary.totalRedirects, 200);
  } finally {
    await srv.teardown();
  }
});

test('preferLanOrigin resolves non-localhost LAN URL for QR/share links while preserving same-origin CSRF & BASE_URL override', async () => {
  const lanIp = getLanIPv4();
  const srv = await startTempServer({ preferLanOrigin: true, sessionSecret: 'lan-secret-0123456789' });
  try {
    const meRes = await fetch(`http://localhost:${srv.port}/api/me`);
    assert.equal(meRes.status, 200);
    const meJson = await meRes.json();
    if (lanIp) {
      assert.equal(meJson.shareOrigin, `http://${lanIp}:${srv.port}`);
    }

    const createRes = await fetch(`http://localhost:${srv.port}/api/links`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: `http://localhost:${srv.port}`,
      },
      body: JSON.stringify({ target_url: 'https://example.org/phone-qr', slug: 'phone-ok' }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    if (lanIp) {
      assert.equal(created.short_url, `http://${lanIp}:${srv.port}/phone-ok`);
      assert.doesNotMatch(created.short_url, /localhost|127\.0\.0\.1/);

      // Self-loop blocking also rejects shortening the LAN shareOrigin URL
      const loopRes = await fetch(`http://localhost:${srv.port}/api/links`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ target_url: `http://${lanIp}:${srv.port}/phone-ok` }),
      });
      assert.equal(loopRes.status, 400);
    }
  } finally {
    await srv.teardown();
  }

  // BASE_URL always takes precedence over LAN auto-discovery
  const prodSrv = await startTempServer({ preferLanOrigin: true, baseUrl: 'https://go.example.com' });
  try {
    const createdProd = await (
      await fetch(`${prodSrv.baseUrl}/api/links`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ target_url: 'https://example.org/prod', slug: 'prod-qr' }),
      })
    ).json();
    assert.equal(createdProd.short_url, 'https://go.example.com/prod-qr');
  } finally {
    await prodSrv.teardown();
  }
});
