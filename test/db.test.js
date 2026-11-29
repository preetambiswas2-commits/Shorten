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
