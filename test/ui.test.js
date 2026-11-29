import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../server.js';

function startRealApp() {
  const app = createApp({ dbPath: ':memory:' });
  return new Promise((resolve) => {
    app.server.listen(0, '127.0.0.1', () => {
      const { port } = app.server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => app.close(),
      });
    });
  });
}

test('serves accessible Sunlit Ceramic HTML shell and static assets with zero em dashes', async () => {
  const srv = await startRealApp();
  try {
    const htmlRes = await fetch(`${srv.baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('content-type') || '', /text\/html/);
    const html = await htmlRes.text();

    assert.match(html, /<html lang="en"/);
    assert.match(html, /<title>[^<]+<\/title>/);
    assert.doesNotMatch(html, /user-scalable\s*=\s*no|maximum-scale\s*=\s*1/i);
    assert.match(html, /href="#main"/);
    assert.equal((html.match(/<h1\b/g) || []).length, 1);
    assert.match(html, /<label[^>]+for="target-url"/);
    assert.match(html, /<label[^>]+for="custom-slug"/);
    assert.match(html, /<label[^>]+for="expires-in"/);
    assert.match(html, /id="theme-toggle"[^>]+aria-pressed=/);
    assert.match(html, /role="alert"/);
    assert.match(html, /id="recent-list"/);
    assert.doesNotMatch(html, /—/);

    for (const [assetPath, expectedType] of [
      ['/styles.css', /text\/css/],
      ['/app.js', /application\/javascript/],
      ['/theme.js', /application\/javascript/],
      ['/qr.js', /application\/javascript/],
    ]) {
      const res = await fetch(`${srv.baseUrl}${assetPath}`);
      assert.equal(res.status, 200, `${assetPath} should return 200`);
      assert.match(res.headers.get('content-type') || '', expectedType);
      const body = await res.text();
      assert.doesNotMatch(body, /—/, `${assetPath} must contain no em dashes`);
    }
  } finally {
    await srv.close();
  }
});

test('styles.css defines verified light/dark tokens, cursor pointer, focus-visible, 44px targets, and reduced motion', () => {
  const css = fs.readFileSync(path.resolve('public/styles.css'), 'utf8');
  assert.match(css, /\[data-theme="light"\]|:root/);
  assert.match(css, /\[data-theme="dark"\]/);
  assert.match(css, /#FBF9F5/i);
  assert.match(css, /#155E3B/i);
  assert.match(css, /#121412/i);
  assert.match(css, /#5CD693/i);
  assert.match(css, /cursor:\s*pointer/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
});
