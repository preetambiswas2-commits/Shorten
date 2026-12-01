import test from 'node:test';
import assert from 'node:assert/strict';
import { parseExpiry, validateCustomSlug, validateGmailAddress, validateTargetUrl } from '../lib/validate.js';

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

  const altSelf = validateTargetUrl('https://alt-host.example/abc', {
    selfHosts: ['sho.rt', 'alt-host.example'],
  });
  assert.equal(altSelf.ok, false);
  assert.equal(altSelf.field, 'target_url');

  const ctrl = validateTargetUrl('https://example.com/\nLocation: evil', {});
  assert.equal(ctrl.ok, false);
  assert.equal(ctrl.field, 'target_url');

  const unicodeRes = validateTargetUrl('https://example.com/🚀?q=東京', {});
  assert.deepEqual(unicodeRes, { ok: true, url: 'https://example.com/%F0%9F%9A%80?q=%E6%9D%B1%E4%BA%AC' });

  // Trailing-dot FQDN & case variations must never bypass self-loop blocking
  assert.equal(validateTargetUrl('https://SHO.RT./abc', { selfOrigin: 'https://sho.rt' }).ok, false);
  assert.equal(validateTargetUrl('https://sho.rt.:443/abc', { selfHost: 'sho.rt' }).ok, false);
  assert.equal(validateTargetUrl('http://LOCALHOST./abc', {}).ok, false);

  // Reject phishing URLs with embedded credentials, loopback, private LAN, CGNAT, or IPv6 internal hosts
  assert.equal(validateTargetUrl('https://google.com:secret@evil.example/', {}).ok, false);
  assert.equal(validateTargetUrl('http://localhost:3000/abc', {}).ok, false);
  assert.equal(validateTargetUrl('http://127.0.0.1:8080/internal', {}).ok, false);
  assert.equal(validateTargetUrl('http://[::1]:3000/abc', {}).ok, false);
  assert.equal(validateTargetUrl('http://169.254.169.254/latest/meta-data', {}).ok, false);
  assert.equal(validateTargetUrl('http://0.0.0.0/admin', {}).ok, false);
  assert.equal(validateTargetUrl('http://10.0.0.1/secret', {}).ok, false);
  assert.equal(validateTargetUrl('http://172.16.5.4/internal', {}).ok, false);
  assert.equal(validateTargetUrl('http://172.31.255.254/internal', {}).ok, false);
  assert.equal(validateTargetUrl('http://192.168.1.1/router', {}).ok, false);
  assert.equal(validateTargetUrl('http://100.64.0.1/cgnat', {}).ok, false);
  assert.equal(validateTargetUrl('http://224.0.0.1/mcast', {}).ok, false);
  assert.equal(validateTargetUrl('http://[::ffff:127.0.0.1]/admin', {}).ok, false);
  assert.equal(validateTargetUrl('http://[::ffff:7f00:1]/admin', {}).ok, false);
  assert.equal(validateTargetUrl('http://[::ffff:169.254.169.254]/latest/meta-data', {}).ok, false);
  assert.equal(validateTargetUrl('http://[::ffff:10.0.0.1]/admin', {}).ok, false);
  assert.equal(validateTargetUrl('http://[::ffff:192.168.1.1]/admin', {}).ok, false);
  assert.equal(validateTargetUrl('http://[fe80::1]/link-local', {}).ok, false);
  assert.equal(validateTargetUrl('http://[fc00::1]/ula', {}).ok, false);
  assert.equal(validateTargetUrl('http://[fd12:3456::1]/ula', {}).ok, false);

  // Public IPv4/IPv6 literals outside reserved ranges remain valid
  assert.equal(validateTargetUrl('https://1.1.1.1/', {}).ok, true);
  assert.equal(validateTargetUrl('http://172.32.0.1/public', {}).ok, true);
  assert.equal(validateTargetUrl('https://[2606:4700:4700::1111]/', {}).ok, true);
  assert.equal(validateTargetUrl('http://[::ffff:1.1.1.1]/', {}).ok, true);

  // Non-string inputs fail cleanly
  assert.equal(validateTargetUrl(null, {}).ok, false);
  assert.equal(validateTargetUrl(12345, {}).ok, false);
});

test('validateCustomSlug handles blank, valid boundaries, non-strings, and reserved slugs', () => {
  assert.deepEqual(validateCustomSlug(''), { ok: true, slug: null });
  assert.deepEqual(validateCustomSlug(undefined), { ok: true, slug: null });
  assert.equal(validateCustomSlug(null).slug, null);
  assert.equal(validateCustomSlug(123).ok, false);
  assert.deepEqual(validateCustomSlug('abc'), { ok: true, slug: 'abc' });
  assert.deepEqual(validateCustomSlug('a'.repeat(32)), { ok: true, slug: 'a'.repeat(32) });
  assert.equal(validateCustomSlug('a'.repeat(33)).ok, false);
  assert.deepEqual(validateCustomSlug('  Launch-26_a  '), { ok: true, slug: 'Launch-26_a' });
  assert.equal(validateCustomSlug('ab').ok, false);
  assert.equal(validateCustomSlug('bad/slug').ok, false);
  assert.equal(validateCustomSlug('API').ok, false);
  assert.equal(validateCustomSlug('healthz').ok, false);
  assert.equal(validateCustomSlug('auth').ok, false);
  assert.equal(validateCustomSlug('docs').ok, false);
  assert.equal(validateCustomSlug('privacy').ok, false);
  assert.equal(validateCustomSlug('terms').ok, false);
  assert.equal(validateCustomSlug('telemetry').ok, false);
  assert.equal(validateCustomSlug('subpage.js').ok, false);
  assert.equal(validateCustomSlug('telemetry.js').ok, false);
  assert.equal(validateCustomSlug('signal-viz.js').ok, false);
  assert.equal(validateCustomSlug('fluid.js').ok, false);
  assert.equal(validateCustomSlug('qr.js').ok, false);
});

test('validateGmailAddress accepts clean emails and rejects invalid formats', () => {
  assert.deepEqual(validateGmailAddress('  Preetam@Gmail.com '), { ok: true, email: 'preetam@gmail.com' });
  assert.equal(validateGmailAddress('').ok, false);
  assert.equal(validateGmailAddress('not-an-email').ok, false);
  assert.equal(validateGmailAddress('bad\n@gmail.com').ok, false);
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
