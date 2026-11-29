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
