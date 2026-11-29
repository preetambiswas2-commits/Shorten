export const RESERVED_SLUGS = new Set([
  'api',
  'healthz',
  'assets',
  'static',
  'styles.css',
  'app.js',
  'theme.js',
  'qr.js',
  'favicon.ico',
  'robots.txt',
]);

export const EXPIRY_MS = Object.freeze({
  never: null,
  '24h': 86_400_000,
  '7d': 604_800_000,
  '30d': 2_592_000_000,
});

const MAX_URL_LENGTH = 2048;
const SLUG_PATTERN = /^[a-zA-Z0-9_-]{3,32}$/;

/** Validate and normalize a user-supplied destination URL for shortening. */
export function validateTargetUrl(raw, opts = {}) {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Enter a valid http:// or https:// URL.', field: 'target_url' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter a URL to shorten.', field: 'target_url' };
  }
  if (trimmed.length > MAX_URL_LENGTH) {
    return { ok: false, error: 'URL must be 2048 characters or fewer.', field: 'target_url' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Enter a valid URL starting with http:// or https://.', field: 'target_url' };
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    return { ok: false, error: 'Only http:// and https:// URLs are supported.', field: 'target_url' };
  }
  const selfOrigin = opts.selfOrigin?.toLowerCase();
  const selfHost = opts.selfHost?.toLowerCase();
  if (
    (selfOrigin && parsed.origin.toLowerCase() === selfOrigin) ||
    (selfHost && parsed.host.toLowerCase() === selfHost)
  ) {
    return { ok: false, error: 'You cannot shorten a URL pointing to this site.', field: 'target_url' };
  }
  return { ok: true, url: trimmed };
}

/** Validate an optional custom slug against format rules and reserved paths. */
export function validateCustomSlug(raw) {
  if (raw === undefined || raw === null) {
    return { ok: true, slug: null };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Custom alias must be text.', field: 'slug' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, slug: null };
  }
  if (!SLUG_PATTERN.test(trimmed)) {
    return {
      ok: false,
      error: 'Custom alias must be 3 to 32 letters, numbers, hyphens, or underscores.',
      field: 'slug',
    };
  }
  if (RESERVED_SLUGS.has(trimmed.toLowerCase())) {
    return { ok: false, error: 'That alias is reserved. Choose a different one.', field: 'slug' };
  }
  return { ok: true, slug: trimmed };
}

/** Map an expiry option string to an absolute timestamp or null. */
export function parseExpiry(raw, nowMs = Date.now()) {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, expiresAt: null };
  }
  if (typeof raw !== 'string' || !Object.hasOwn(EXPIRY_MS, raw)) {
    return { ok: false, error: 'Choose Never, 24 hours, 7 days, or 30 days.', field: 'expires_in' };
  }
  const duration = EXPIRY_MS[raw];
  return { ok: true, expiresAt: duration === null ? null : nowMs + duration };
}
