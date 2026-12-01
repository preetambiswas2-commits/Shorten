import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
} from '../lib/db.js';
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

test('rate limiter bounds map capacity by evicting oldest entry', () => {
  const limiter = createRateLimiter({ windowMs: 60_000, maxRequests: 1, maxEntries: 2 });
  assert.equal(limiter.check('ip-1', 1000).allowed, true);
  assert.equal(limiter.check('ip-2', 1000).allowed, true);
  assert.equal(limiter.check('ip-3', 1000).allowed, true);
  // ip-1 was evicted when ip-3 was added, so ip-1 starts fresh instead of leaking memory
  assert.equal(limiter.check('ip-1', 1000).allowed, true);
});

test('scoped link listing, claimLinks, deleteOwnedLink, and getTelemetrySnapshot track real events', () => {
  const db = openDatabase(':memory:');
  const created1 = createLink(db, {
    targetUrl: 'https://example.com/a',
    customSlug: 'alpha',
    nowMs: 10_000,
    ownerEmail: 'me@gmail.com',
  });
  const created2 = createLink(db, {
    targetUrl: 'https://example.com/b',
    customSlug: 'bravo',
    nowMs: 12_000,
    ownerEmail: null,
  });
  assert.equal(created1.ok, true);
  assert.equal(created2.ok, true);

  recordLinkEvent(db, {
    slug: 'alpha',
    occurredAt: 15_000,
    eventType: 'redirect',
    referrerHost: 'mail.google.com',
    deviceKind: 'Desktop',
  });
  recordLinkEvent(db, {
    slug: 'alpha',
    occurredAt: 16_000,
    eventType: 'redirect',
    referrerHost: null,
    deviceKind: 'Mobile',
  });

  const mine = listLinks(db, { ownerEmail: 'me@gmail.com', nowMs: 20_000 });
  assert.equal(mine.length, 1);
  assert.equal(mine[0].slug, 'alpha');
  assert.equal(mine[0].redirects, 2);

  assert.equal(claimLinks(db, ['bravo'], 'me@gmail.com'), 1);
  assert.equal(listLinks(db, { ownerEmail: 'me@gmail.com', nowMs: 20_000 }).length, 2);

  const snap = getTelemetrySnapshot(db, {
    ownerEmail: 'me@gmail.com',
    windowMs: 60_000,
    nowMs: 20_000,
  });
  assert.equal(snap.summary.totalLinks, 2);
  assert.equal(snap.summary.totalRedirects, 2);
  assert.equal(snap.timeline.length, 24);
  assert.equal(snap.devices.length, 2);
  assert.equal(snap.slugDevices.some((sd) => sd.slug === 'alpha' && sd.device_kind === 'Desktop' && sd.count === 1), true);
  assert.equal(snap.referrers.some((r) => r.host === 'mail.google.com'), true);

  assert.equal(deleteOwnedLink(db, 'alpha', 'stranger@gmail.com'), false);
  assert.equal(deleteOwnedLink(db, 'alpha', 'me@gmail.com'), true);
  assert.equal(findLink(db, 'alpha', 20_000).status, 'missing');

  // Anonymous scope lookup must never disclose Gmail-owned links
  assert.equal(listLinks(db, { ownerEmail: null, slugs: ['bravo'], nowMs: 20_000 }).length, 0);
  db.close();
});

test('findLink LRU cache stays coherent across expiry, reclaim, deletion, and pruning under scale', () => {
  const db = openDatabase(':memory:');

  // Populate > 4096 entries to exercise LRU eviction cleanly while keeping DB lookups intact
  for (let i = 0; i < 4250; i++) {
    const slug = `s${String(i).padStart(4, '0')}`;
    const res = createLink(db, {
      targetUrl: `https://example.com/${i}`,
      customSlug: slug,
      expiresAt: i < 50 ? 5000 : null,
      nowMs: 1000,
      ownerEmail: 'heavy@gmail.com',
    });
    assert.equal(res.ok, true);
  }

  // Oldest evicted from RAM cache still resolves accurately from SQLite
  const coldHit = findLink(db, 's0000', 2000);
  assert.equal(coldHit.status, 'active');
  assert.equal(coldHit.link.target_url, 'https://example.com/0');

  // Cached active link immediately expires when clock advances past expires_at
  const nowExpired = findLink(db, 's0000', 5000);
  assert.equal(nowExpired.status, 'expired');

  // Pruning expired rows removes old expired links + events cleanly without touching active links
  const pruned = pruneExpiredLinks(db, 6000);
  assert.equal(pruned, 50);
  assert.equal(findLink(db, 's0000', 6000).status, 'missing');
  assert.equal(findLink(db, 's4200', 6000).status, 'active');

  // Delete invalidates cache coherently
  assert.equal(deleteOwnedLink(db, 's4200', 'HEAVY@gmail.com'), true);
  assert.equal(findLink(db, 's4200', 6000).status, 'missing');
  db.close();
});

test('rate limiter handles high-cardinality saturation in O(1) without leaking memory', () => {
  const limiter = createRateLimiter({ windowMs: 1000, maxRequests: 2, maxEntries: 500 });
  const t0 = performance.now();
  for (let i = 0; i < 6000; i++) {
    const res = limiter.check(`ip-${i}`, 10_000 + (i > 3000 ? 2000 : 0));
    assert.equal(res.allowed, true);
  }
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 200, `Expected O(1) flood handling under 200ms, took ${elapsedMs}ms`);
});

test('telemetry snapshot aggregates multi-link devices, top-6 referrers, and timeline accurately', () => {
  const db = openDatabase(':memory:');
  createLink(db, { targetUrl: 'https://a.example/1', customSlug: 'linkA', nowMs: 100_000, ownerEmail: 'u@gmail.com' });
  createLink(db, { targetUrl: 'https://b.example/2', customSlug: 'linkB', nowMs: 101_000, ownerEmail: 'u@gmail.com' });

  const refs = ['mail.google.com', 'x.com', 'news.ycombinator.com', 'reddit.com', 'linkedin.com', 'slack.com', 'discord.com'];
  for (let i = 0; i < 70; i++) {
    recordLinkEvent(db, {
      slug: i % 2 === 0 ? 'linkA' : 'linkB',
      occurredAt: 102_000 + i * 500,
      eventType: 'redirect',
      referrerHost: refs[i % refs.length],
      deviceKind: i % 3 === 0 ? 'Mobile' : 'Desktop',
    });
  }

  const snap = getTelemetrySnapshot(db, { ownerEmail: 'u@gmail.com', windowMs: 3_600_000, nowMs: 150_000 });
  assert.equal(snap.summary.totalLinks, 2);
  assert.equal(snap.summary.totalRedirects, 70);
  assert.equal(snap.referrers.length, 6);
  assert.equal(snap.recentEvents.length, 20);
  const devSum = snap.devices.reduce((acc, d) => acc + d.count, 0);
  const slugDevSum = snap.slugDevices.reduce((acc, d) => acc + d.count, 0);
  assert.equal(devSum, 70);
  assert.equal(slugDevSum, 70);
  db.close();
});
