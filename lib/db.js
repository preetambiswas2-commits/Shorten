import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { RESERVED_SLUGS } from './validate.js';

const SLUG_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const RANDOM_SLUG_LENGTH = 7;
const MAX_RANDOM_ATTEMPTS = 5;

function generateRandomSlug() {
  let out = '';
  for (let i = 0; i < RANDOM_SLUG_LENGTH; i++) {
    out += SLUG_ALPHABET[randomInt(SLUG_ALPHABET.length)];
  }
  return out;
}

/** Open the SQLite database, enable WAL mode for disk files, and ensure schema exists. */
export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA busy_timeout = 5000;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS links (
      slug TEXT PRIMARY KEY COLLATE NOCASE,
      target_url TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_links_expires_at ON links(expires_at);
  `);
  return db;
}

/** Persist a new shortened link, reclaiming expired custom aliases atomically. */
export function createLink(db, { targetUrl, customSlug = null, expiresAt = null, nowMs = Date.now() }) {
  const selectStmt = db.prepare('SELECT slug, expires_at FROM links WHERE slug = ?');
  const deleteStmt = db.prepare('DELETE FROM links WHERE slug = ?');
  const insertStmt = db.prepare(
    'INSERT INTO links (slug, target_url, created_at, expires_at) VALUES (?, ?, ?, ?)'
  );

  function tryInsertSlug(slug) {
    const existing = selectStmt.get(slug);
    if (existing) {
      if (existing.expires_at === null || existing.expires_at > nowMs) {
        return false;
      }
      deleteStmt.run(slug);
    }
    insertStmt.run(slug, targetUrl, nowMs, expiresAt);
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
      return {
        ok: true,
        link: { slug: customSlug, target_url: targetUrl, created_at: nowMs, expires_at: expiresAt },
      };
    }

    for (let attempt = 0; attempt < MAX_RANDOM_ATTEMPTS; attempt++) {
      const candidate = generateRandomSlug();
      if (RESERVED_SLUGS.has(candidate.toLowerCase())) {
        continue;
      }
      if (tryInsertSlug(candidate)) {
        db.exec('COMMIT');
        return {
          ok: true,
          link: { slug: candidate, target_url: targetUrl, created_at: nowMs, expires_at: expiresAt },
        };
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
  const row = db
    .prepare('SELECT slug, target_url, created_at, expires_at FROM links WHERE slug = ?')
    .get(slug);
  if (!row) {
    return { status: 'missing' };
  }
  if (row.expires_at !== null && row.expires_at <= nowMs) {
    return { status: 'expired', link: row };
  }
  return { status: 'active', link: row };
}

/** Verify the SQLite connection responds to queries. */
export function pingDb(db) {
  try {
    db.prepare('SELECT 1').get();
    return true;
  } catch {
    return false;
  }
}
