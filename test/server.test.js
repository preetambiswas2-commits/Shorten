import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';

function startTempServer(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shorten-srv-'));
  const publicDir = path.join(dir, 'public');
  fs.mkdirSync(publicDir, { recursive: true });
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><html lang="en"><body>ok</body></html>');
  fs.writeFileSync(path.join(publicDir, 'styles.css'), 'body{margin:0}');
  fs.writeFileSync(path.join(publicDir, 'app.js'), 'console.log(1);');
  fs.writeFileSync(path.join(publicDir, 'theme.js'), 'document.documentElement.dataset.theme="light";');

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
  } finally {
    await srv.teardown();
  }
});
