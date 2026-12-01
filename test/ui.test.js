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

test('serves accessible home and telemetry HTML shells and static assets with zero em dashes', async () => {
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
    assert.match(html, /src="\/theme\.js"/);
    assert.match(html, /id="theme-toggle"/);
    assert.match(html, /id="account-btn"/);
    assert.match(html, /id="telemetry-nav-btn"[^>]+hidden/);
    assert.match(html, /href="\/telemetry"/);
    assert.doesNotMatch(html, /id="motion-toggle"/);
    assert.match(html, /id="fluid-canvas"/);
    assert.match(html, /id="signal-canvas"/);
    assert.doesNotMatch(html, /id="sample-url-btn"/);
    assert.match(html, /class="footer-pill"/);
    assert.match(html, /href="\/docs"/);
    assert.match(html, /href="\/privacy"/);
    assert.match(html, /href="\/terms"/);
    assert.doesNotMatch(html, /class="footer-status-link"/);
    assert.match(html, /role="alert"/);
    assert.match(html, /id="recent-list"/);
    assert.doesNotMatch(html, /—/);

    for (const pagePath of ['/telemetry', '/docs', '/privacy', '/terms']) {
      const pageRes = await fetch(`${srv.baseUrl}${pagePath}`);
      assert.equal(pageRes.status, 200, `${pagePath} should return 200`);
      assert.match(pageRes.headers.get('content-type') || '', /text\/html/);
      const pageHtml = await pageRes.text();
      assert.equal((pageHtml.match(/<h1\b/g) || []).length, 1, `${pagePath} must have one h1`);
      assert.doesNotMatch(pageHtml, /—/, `${pagePath} must have zero em dashes`);
      assert.match(pageHtml, /src="\/theme\.js"/, `${pagePath} must load /theme.js`);
      assert.match(pageHtml, /id="theme-toggle"/, `${pagePath} must render theme toggle`);
      if (pagePath === '/telemetry') {
        assert.match(pageHtml, /id="telemetry-gate"/);
        assert.match(pageHtml, /id="telemetry-dashboard"[^>]+hidden/);
        assert.match(pageHtml, /id="orbital-flow-canvas"/);
        assert.match(pageHtml, /id="velocity-chart-canvas"/);
        assert.match(pageHtml, /id="account-btn"/);
      }
    }

    for (const [assetPath, expectedType] of [
      ['/styles.css', /text\/css/],
      ['/theme.js', /application\/javascript/],
      ['/app.js', /application\/javascript/],
      ['/telemetry.js', /application\/javascript/],
      ['/subpage.js', /application\/javascript/],
      ['/fluid.js', /application\/javascript/],
      ['/signal-viz.js', /application\/javascript/],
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

test('styles.css defines Petrol Blue / Ivory / Saffron Gold 60-30-10 dark and light tokens, hidden enforcement, cursor pointer, focus-visible, 44px targets, and reduced motion', () => {
  const css = fs.readFileSync(path.resolve('public/styles.css'), 'utf8');
  assert.match(css, /:root\s*,/);
  assert.match(css, /\[data-theme="dark"\]/);
  assert.match(css, /\[data-theme="light"\]/);
  assert.match(css, /#092430/i);
  assert.match(css, /#F8F4EA/i);
  assert.match(css, /#F2AE23/i);
  assert.match(css, /#7D4800/i);
  assert.match(css, /#0B2733/i);
  assert.match(css, /\[hidden\]\s*\{[^}]*display:\s*none\s*!important/);
  assert.match(css, /cursor:\s*pointer/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
});
