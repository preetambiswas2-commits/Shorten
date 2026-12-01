import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { RESERVED_SLUGS } from './validate.js';

const SLUG_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const RANDOM_SLUG_LENGTH = 7;
const MAX_RANDOM_ATTEMPTS = 5;
const TELEMETRY_BUCKETS = 24;

function generateRandomSlug() {
  let out = '';
  for (let i = 0; i < RANDOM_SLUG_LENGTH; i++) {
    out += SLUG_ALPHABET[randomInt(SLUG_ALPHABET.length)];
  }
  return out;
}

function safeHost(rawUrl) {
  try {
    return new URL(rawUrl).host;
  } catch {
    return '';
  }
}

/** Open the SQLite database, enable WAL mode for disk files, and ensure schema exists. */
export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA temp_store = MEMORY;');
  db.exec('PRAGMA cache_size = -16000;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
    db.exec('PRAGMA mmap_size = 67108864;');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS links (
      slug TEXT PRIMARY KEY COLLATE NOCASE,
      target_url TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER,
      owner_email TEXT
    );
  `);

  // Migrate existing SQLite files created before owner_email existed
  const cols = db.prepare('PRAGMA table_info(links)').all();
  if (!cols.some((col) => col.name === 'owner_email')) {
    db.exec('ALTER TABLE links ADD COLUMN owner_email TEXT;');
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_links_expires_at ON links(expires_at);
    CREATE INDEX IF NOT EXISTS idx_links_owner ON links(owner_email, created_at DESC);

    CREATE TABLE IF NOT EXISTS link_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL COLLATE NOCASE,
      occurred_at INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      referrer_host TEXT,
      device_kind TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_events_slug_time ON link_events(slug, occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_events_slug_type_time ON link_events(slug, event_type, occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_events_time ON link_events(occurred_at DESC);
  `);

  return db;
}

const DB_STATE = new WeakMap();
const LINK_CACHE_LIMIT = 4096;

function getDbState(db) {
  let state = DB_STATE.get(db);
  if (!state) {
    state = {
      cache: new Map(),
      s: {
        selectSlug: db.prepare('SELECT slug, expires_at FROM links WHERE slug = ?'),
        selectOwner: db.prepare('SELECT slug, owner_email FROM links WHERE slug = ?'),
        findSlug: db.prepare('SELECT slug, target_url, created_at, expires_at, owner_email FROM links WHERE slug = ?'),
        deleteLink: db.prepare('DELETE FROM links WHERE slug = ?'),
        deleteEvents: db.prepare('DELETE FROM link_events WHERE slug = ?'),
        insertLink: db.prepare(
          'INSERT INTO links (slug, target_url, created_at, expires_at, owner_email) VALUES (?, ?, ?, ?, ?)'
        ),
        insertEvent: db.prepare(
          'INSERT INTO link_events (slug, occurred_at, event_type, referrer_host, device_kind) VALUES (?, ?, ?, ?, ?)'
        ),
        listByOwner: db.prepare(
          `SELECT
             l.slug,
             l.target_url,
             l.created_at,
             l.expires_at,
             l.owner_email,
             COALESCE(SUM(CASE WHEN e.event_type = 'redirect' THEN 1 ELSE 0 END), 0) AS redirects,
             MAX(CASE WHEN e.event_type = 'redirect' THEN e.occurred_at ELSE NULL END) AS last_clicked_at
           FROM links l
           LEFT JOIN link_events e ON e.slug = l.slug
           WHERE l.owner_email = ?
           GROUP BY l.slug
           ORDER BY l.created_at DESC
           LIMIT ?`
        ),
        ownerCreates: db.prepare(
          `SELECT COUNT(*) AS cnt
           FROM link_events e
           INNER JOIN links l ON l.slug = e.slug
           WHERE l.owner_email = ? AND e.event_type = 'create'`
        ),
        ownerWindowEvents: db.prepare(
          `SELECT e.occurred_at, e.event_type
           FROM link_events e
           INNER JOIN links l ON l.slug = e.slug
           WHERE l.owner_email = ? AND e.occurred_at >= ? AND e.occurred_at <= ?
           ORDER BY e.occurred_at DESC
           LIMIT 5000`
        ),
        ownerSlugDevices: db.prepare(
          `SELECT e.slug AS slug, COALESCE(e.device_kind, 'Direct') AS device_kind, COUNT(*) AS count
           FROM link_events e
           INNER JOIN links l ON l.slug = e.slug
           WHERE l.owner_email = ? AND e.event_type = 'redirect'
           GROUP BY e.slug, COALESCE(e.device_kind, 'Direct')
           ORDER BY count DESC`
        ),
        ownerReferrers: db.prepare(
          `SELECT COALESCE(NULLIF(e.referrer_host, ''), 'Direct / QR') AS host, COUNT(*) AS count
           FROM link_events e
           INNER JOIN links l ON l.slug = e.slug
           WHERE l.owner_email = ? AND e.event_type = 'redirect'
           GROUP BY COALESCE(NULLIF(e.referrer_host, ''), 'Direct / QR')
           ORDER BY count DESC
           LIMIT 6`
        ),
        ownerRecentEvents: db.prepare(
          `SELECT e.id, e.slug, e.occurred_at, e.event_type, e.referrer_host, e.device_kind
           FROM link_events e
           INNER JOIN links l ON l.slug = e.slug
           WHERE l.owner_email = ?
           ORDER BY e.occurred_at DESC, e.id DESC
           LIMIT 20`
        ),
        pruneEvents: db.prepare(
          'DELETE FROM link_events WHERE slug IN (SELECT slug FROM links WHERE expires_at IS NOT NULL AND expires_at < ?)'
        ),
        pruneLinks: db.prepare('DELETE FROM links WHERE expires_at IS NOT NULL AND expires_at < ?'),
        ping: db.prepare('SELECT 1'),
      },
    };
    DB_STATE.set(db, state);
  }
  return state;
}

function cacheSetLink(cache, row) {
  const key = row.slug.toLowerCase();
  if (cache.has(key)) cache.delete(key);
  else if (cache.size >= LINK_CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(key, row);
}

/** Persist a new shortened link, reclaiming expired custom aliases atomically. */
export function createLink(
  db,
  { targetUrl, customSlug = null, expiresAt = null, nowMs = Date.now(), ownerEmail = null }
) {
  const normalizedOwner = typeof ownerEmail === 'string' && ownerEmail.trim()
    ? ownerEmail.trim().toLowerCase()
    : null;

  const { s, cache } = getDbState(db);

  function tryInsertSlug(slug) {
    const existing = s.selectSlug.get(slug);
    if (existing) {
      if (existing.expires_at === null || existing.expires_at > nowMs) {
        return false;
      }
      s.deleteEvents.run(slug);
      s.deleteLink.run(slug);
    }
    s.insertLink.run(slug, targetUrl, nowMs, expiresAt, normalizedOwner);
    s.insertEvent.run(slug, nowMs, 'create', null, 'Direct');
    return true;
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    if (customSlug) {
      if (!tryInsertSlug(customSlug)) {
        db.exec('ROLLBACK');
        return { ok: false, reason: 'conflict' };
      }
      db.exec('COMMIT');
      const link = {
        slug: customSlug,
        target_url: targetUrl,
        created_at: nowMs,
        expires_at: expiresAt,
        owner_email: normalizedOwner,
      };
      cacheSetLink(cache, link);
      return { ok: true, link };
    }

    for (let attempt = 0; attempt < MAX_RANDOM_ATTEMPTS; attempt++) {
      const candidate = generateRandomSlug();
      if (RESERVED_SLUGS.has(candidate.toLowerCase())) {
        continue;
      }
      if (tryInsertSlug(candidate)) {
        db.exec('COMMIT');
        const link = {
          slug: candidate,
          target_url: targetUrl,
          created_at: nowMs,
          expires_at: expiresAt,
          owner_email: normalizedOwner,
        };
        cacheSetLink(cache, link);
        return { ok: true, link };
      }
    }

    db.exec('ROLLBACK');
    return { ok: false, reason: 'exhausted' };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure if already rolled back
    }
    throw err;
  }
}

/** Look up a link by slug and classify whether it is active, expired, or missing. */
export function findLink(db, slug, nowMs = Date.now()) {
  const { s, cache } = getDbState(db);
  const key = String(slug || '').toLowerCase();
  let row = cache.get(key);
  if (row) {
    // Refresh MRU position cleanly
    cache.delete(key);
    cache.set(key, row);
  } else {
    row = s.findSlug.get(slug);
    if (!row) {
      return { status: 'missing' };
    }
    if (row.expires_at === null || row.expires_at > nowMs) {
      cacheSetLink(cache, row);
    }
  }
  if (row.expires_at !== null && row.expires_at <= nowMs) {
    cache.delete(key);
    return { status: 'expired', link: row };
  }
  return { status: 'active', link: row };
}

/** Record a redirect or expiration hit for real link telemetry. */
export function recordLinkEvent(
  db,
  { slug, occurredAt = Date.now(), eventType, referrerHost = null, deviceKind = 'Direct' }
) {
  getDbState(db).s.insertEvent.run(slug, occurredAt, eventType, referrerHost || null, deviceKind || 'Direct');
}

function buildScopeFilter({ ownerEmail = null, slugs = [] } = {}) {
  const normalizedOwner = typeof ownerEmail === 'string' && ownerEmail.trim()
    ? ownerEmail.trim().toLowerCase()
    : null;
  const cleanSlugs = Array.isArray(slugs)
    ? [...new Set(slugs.map((s) => String(s || '').trim()).filter(Boolean))].slice(0, 32)
    : [];

  if (normalizedOwner && cleanSlugs.length > 0) {
    const placeholders = cleanSlugs.map(() => '?').join(',');
    return {
      hasScope: true,
      whereSql: `(l.owner_email = ? OR (l.owner_email IS NULL AND l.slug IN (${placeholders})))`,
      params: [normalizedOwner, ...cleanSlugs],
    };
  }
  if (normalizedOwner) {
    return {
      hasScope: true,
      whereSql: 'l.owner_email = ?',
      params: [normalizedOwner],
    };
  }
  if (cleanSlugs.length > 0) {
    const placeholders = cleanSlugs.map(() => '?').join(',');
    return {
      hasScope: true,
      whereSql: `l.owner_email IS NULL AND l.slug IN (${placeholders})`,
      params: cleanSlugs,
    };
  }
  return { hasScope: false, whereSql: '1 = 0', params: [] };
}

/** List scoped links along with real SQLite redirect counts and expiry status. */
export function listLinks(db, { ownerEmail = null, slugs = [], limit = 16, nowMs = Date.now() } = {}) {
  const scope = buildScopeFilter({ ownerEmail, slugs });
  if (!scope.hasScope) return [];

  const cappedLimit = Math.max(1, Math.min(50, Number(limit) || 16));
  const normalizedOwner = typeof ownerEmail === 'string' && ownerEmail.trim()
    ? ownerEmail.trim().toLowerCase()
    : null;
  const rows = normalizedOwner && (!Array.isArray(slugs) || !slugs.length)
    ? getDbState(db).s.listByOwner.all(normalizedOwner, cappedLimit)
    : db
        .prepare(
          `SELECT
             l.slug,
             l.target_url,
             l.created_at,
             l.expires_at,
             l.owner_email,
             COALESCE(SUM(CASE WHEN e.event_type = 'redirect' THEN 1 ELSE 0 END), 0) AS redirects,
             MAX(CASE WHEN e.event_type = 'redirect' THEN e.occurred_at ELSE NULL END) AS last_clicked_at
           FROM links l
           LEFT JOIN link_events e ON e.slug = l.slug
           WHERE ${scope.whereSql}
           GROUP BY l.slug
           ORDER BY l.created_at DESC
           LIMIT ?`
        )
        .all(...scope.params, cappedLimit);

  return rows.map((row) => ({
    ...row,
    redirects: Number(row.redirects || 0),
    status: row.expires_at !== null && row.expires_at <= nowMs ? 'expired' : 'active',
  }));
}

/** Claim unowned browser-created links under the signed-in Gmail owner. */
export function claimLinks(db, slugs, ownerEmail) {
  const normalizedOwner = typeof ownerEmail === 'string' ? ownerEmail.trim().toLowerCase() : '';
  if (!normalizedOwner || !Array.isArray(slugs) || !slugs.length) return 0;

  const cleanSlugs = [...new Set(slugs.map((s) => String(s || '').trim()).filter(Boolean))].slice(0, 32);
  if (!cleanSlugs.length) return 0;

  const placeholders = cleanSlugs.map(() => '?').join(',');
  const result = db
    .prepare(`UPDATE links SET owner_email = ? WHERE owner_email IS NULL AND slug IN (${placeholders})`)
    .run(normalizedOwner, ...cleanSlugs);
  const { cache } = getDbState(db);
  for (const s of cleanSlugs) cache.delete(s.toLowerCase());
  return Number(result.changes || 0);
}

/** Delete a link and its telemetry events when authorized by the owning Gmail account. */
export function deleteOwnedLink(db, slug, ownerEmail) {
  const normalizedOwner = typeof ownerEmail === 'string' ? ownerEmail.trim().toLowerCase() : '';
  if (!normalizedOwner || !slug) return false;

  const { s, cache } = getDbState(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = s.selectOwner.get(slug);
    if (!existing || existing.owner_email?.toLowerCase() !== normalizedOwner) {
      db.exec('ROLLBACK');
      return false;
    }
    s.deleteEvents.run(slug);
    s.deleteLink.run(slug);
    db.exec('COMMIT');
    cache.delete(String(slug).toLowerCase());
    return true;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure
    }
    throw err;
  }
}

/** Remove links and telemetry older than cutoffTimestampMs so expired rows do not grow indefinitely. */
export function pruneExpiredLinks(db, olderThanMs) {
  const { s, cache } = getDbState(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    s.pruneEvents.run(olderThanMs);
    const result = s.pruneLinks.run(olderThanMs);
    db.exec('COMMIT');
    const deleted = Number(result.changes || 0);
    if (deleted > 0) cache.clear();
    return deleted;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure
    }
    throw err;
  }
}

/** Compute real telemetry metrics, 24-bucket time series, device splits, and event feed. */
export function getTelemetrySnapshot(
  db,
  { ownerEmail = null, slugs = [], windowMs = 86_400_000, nowMs = Date.now() } = {}
) {
  const scope = buildScopeFilter({ ownerEmail, slugs });
  const safeWindowMs = Math.max(60_000, Number(windowMs) || 86_400_000);
  const startMs = nowMs - safeWindowMs;
  const bucketMs = safeWindowMs / TELEMETRY_BUCKETS;

  const timeline = Array.from({ length: TELEMETRY_BUCKETS }, (_, i) => ({
    ts: Math.round(startMs + i * bucketMs),
    creates: 0,
    redirects: 0,
    expired: 0,
  }));

  if (!scope.hasScope) {
    return {
      summary: {
        totalLinks: 0,
        activeLinks: 0,
        expiredLinks: 0,
        totalRedirects: 0,
        totalCreates: 0,
        eventsInWindow: 0,
      },
      windowMs: safeWindowMs,
      timeline,
      links: [],
      devices: [],
      slugDevices: [],
      referrers: [],
      recentEvents: [],
    };
  }

  const links = listLinks(db, { ownerEmail, slugs, limit: 32, nowMs }).map((row) => ({
    ...row,
    target_host: safeHost(row.target_url),
  }));

  let activeLinks = 0;
  let expiredLinks = 0;
  let totalRedirects = 0;
  for (const item of links) {
    if (item.status === 'expired') expiredLinks++;
    else activeLinks++;
    totalRedirects += item.redirects;
  }

  const normalizedOwner = typeof ownerEmail === 'string' && ownerEmail.trim()
    ? ownerEmail.trim().toLowerCase()
    : null;
  const ownerOnly = Boolean(normalizedOwner && (!Array.isArray(slugs) || !slugs.length));
  const { s } = getDbState(db);

  const totalCreatesRow = ownerOnly
    ? s.ownerCreates.get(normalizedOwner)
    : db
        .prepare(
          `SELECT COUNT(*) AS cnt
           FROM link_events e
           INNER JOIN links l ON l.slug = e.slug
           WHERE ${scope.whereSql} AND e.event_type = 'create'`
        )
        .get(...scope.params);
  const totalCreates = Number(totalCreatesRow?.cnt || links.length);

  const windowEvents = ownerOnly
    ? s.ownerWindowEvents.all(normalizedOwner, startMs, nowMs + 1000)
    : db
        .prepare(
          `SELECT e.occurred_at, e.event_type
           FROM link_events e
           INNER JOIN links l ON l.slug = e.slug
           WHERE ${scope.whereSql} AND e.occurred_at >= ? AND e.occurred_at <= ?
           ORDER BY e.occurred_at DESC
           LIMIT 5000`
        )
        .all(...scope.params, startMs, nowMs + 1000);

  for (const ev of windowEvents) {
    const rawIdx = Math.floor((ev.occurred_at - startMs) / bucketMs);
    const idx = Math.max(0, Math.min(TELEMETRY_BUCKETS - 1, rawIdx));
    if (ev.event_type === 'create') timeline[idx].creates++;
    else if (ev.event_type === 'expired') timeline[idx].expired++;
    else timeline[idx].redirects++;
  }

  const slugDeviceRows = ownerOnly
    ? s.ownerSlugDevices.all(normalizedOwner)
    : db
        .prepare(
          `SELECT e.slug AS slug, COALESCE(e.device_kind, 'Direct') AS device_kind, COUNT(*) AS count
           FROM link_events e
           INNER JOIN links l ON l.slug = e.slug
           WHERE ${scope.whereSql} AND e.event_type = 'redirect'
           GROUP BY e.slug, COALESCE(e.device_kind, 'Direct')
           ORDER BY count DESC`
        )
        .all(...scope.params);

  // Derive overall device counts in memory from slugDevices to avoid a duplicate SQLite join scan
  const deviceCounts = new Map();
  const slugDevices = slugDeviceRows.map((sd) => {
    const count = Number(sd.count || 0);
    deviceCounts.set(sd.device_kind, (deviceCounts.get(sd.device_kind) || 0) + count);
    return {
      slug: sd.slug,
      device_kind: sd.device_kind,
      count,
    };
  });
  const devices = Array.from(deviceCounts.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);

  const referrerRows = ownerOnly
    ? s.ownerReferrers.all(normalizedOwner)
    : db
        .prepare(
          `SELECT COALESCE(NULLIF(e.referrer_host, ''), 'Direct / QR') AS host, COUNT(*) AS count
           FROM link_events e
           INNER JOIN links l ON l.slug = e.slug
           WHERE ${scope.whereSql} AND e.event_type = 'redirect'
           GROUP BY COALESCE(NULLIF(e.referrer_host, ''), 'Direct / QR')
           ORDER BY count DESC
           LIMIT 6`
        )
        .all(...scope.params);

  const recentEvents = ownerOnly
    ? s.ownerRecentEvents.all(normalizedOwner)
    : db
        .prepare(
          `SELECT e.id, e.slug, e.occurred_at, e.event_type, e.referrer_host, e.device_kind
           FROM link_events e
           INNER JOIN links l ON l.slug = e.slug
           WHERE ${scope.whereSql}
           ORDER BY e.occurred_at DESC, e.id DESC
           LIMIT 20`
        )
        .all(...scope.params);

  return {
    summary: {
      totalLinks: links.length,
      activeLinks,
      expiredLinks,
      totalRedirects,
      totalCreates,
      eventsInWindow: windowEvents.length,
    },
    windowMs: safeWindowMs,
    timeline,
    links: links.sort((a, b) => b.redirects - a.redirects || b.created_at - a.created_at),
    devices,
    slugDevices,
    referrers: referrerRows.map((r) => ({ host: r.host, count: Number(r.count || 0) })),
    recentEvents,
  };
}

/** Verify the SQLite connection responds to queries. */
export function pingDb(db) {
  try {
    getDbState(db).s.ping.get();
    return true;
  } catch {
    return false;
  }
}
