export const RESERVED_SLUGS = new Set([
  'api',
  'auth',
  'docs',
  'privacy',
  'terms',
  'healthz',
  'assets',
  'static',
  'telemetry',
  'styles.css',
  'app.js',
  'theme.js',
  'fluid.js',
  'signal-viz.js',
  'telemetry.js',
  'subpage.js',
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

// Control characters that must never appear in a stored URL
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

function isDisallowedIpv4Bytes(a, b) {
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isPrivateOrLoopbackHostname(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host === '0.0.0.0' || host === '::1' || host === '::') {
    return true;
  }

  // Handle IPv4 literals
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    const parts = host.split('.').map(Number);
    return isDisallowedIpv4Bytes(parts[0], parts[1]);
  }

  // Handle IPv4-mapped IPv6 literals in both dotted-quad and canonical WHATWG hex form (e.g. ::ffff:7f00:1)
  if (host.startsWith('::ffff:')) {
    const tail = host.slice(7);
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(tail)) {
      const parts = tail.split('.').map(Number);
      return isDisallowedIpv4Bytes(parts[0], parts[1]);
    }
    if (/^[0-9a-f]{1,4}(?::[0-9a-f]{1,4})?$/.test(tail)) {
      const colonIdx = tail.indexOf(':');
      const hi = colonIdx >= 0 ? parseInt(tail.slice(0, colonIdx), 16) : 0;
      return isDisallowedIpv4Bytes((hi >>> 8) & 0xff, hi & 0xff);
    }
    return true;
  }

  // Handle IPv6 ULA (fc00::/7), link-local (fe80::/10), and multicast (ff00::/8)
  const colonIdx = host.indexOf(':');
  if (colonIdx > 0) {
    const firstWord = parseInt(host.slice(0, colonIdx), 16);
    if (Number.isFinite(firstWord)) {
      if ((firstWord & 0xfe00) === 0xfc00) return true;
      if ((firstWord & 0xffc0) === 0xfe80) return true;
      if ((firstWord & 0xff00) === 0xff00) return true;
    }
  }
  return false;
}

function normalizeHostAuthority(authority) {
  const raw = String(authority || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.startsWith('[')) {
    return raw;
  }
  const colonIdx = raw.indexOf(':');
  if (colonIdx >= 0) {
    const hostPart = raw.slice(0, colonIdx).replace(/\.+$/, '');
    const portPart = raw.slice(colonIdx);
    return `${hostPart}${portPart}`;
  }
  return raw.replace(/\.+$/, '');
}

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
  if (CONTROL_CHAR_RE.test(trimmed)) {
    return { ok: false, error: 'URL contains invalid control characters.', field: 'target_url' };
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
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URLs containing embedded usernames or passwords are not allowed.', field: 'target_url' };
  }
  if (isPrivateOrLoopbackHostname(parsed.hostname)) {
    return { ok: false, error: 'Localhost, loopback, and metadata addresses cannot be shortened.', field: 'target_url' };
  }
  // Block self-redirects by origin, host, or any extra hosts the caller provides (normalized against trailing dot FQDNs)
  const blockedHosts = new Set();
  if (opts.selfOrigin) blockedHosts.add(normalizeHostAuthority(new URL(opts.selfOrigin).host));
  if (opts.selfHost) blockedHosts.add(normalizeHostAuthority(opts.selfHost));
  if (opts.selfHosts) {
    for (const h of opts.selfHosts) {
      if (h) blockedHosts.add(normalizeHostAuthority(h));
    }
  }
  if (blockedHosts.has(normalizeHostAuthority(parsed.host))) {
    return { ok: false, error: 'You cannot shorten a URL pointing to this site.', field: 'target_url' };
  }
  // Return parsed.href so non-ASCII chars are percent-encoded for safe Location headers
  return { ok: true, url: parsed.href };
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

/** Validate a user-supplied personal Gmail/Google email for local account mode. */
export function validateGmailAddress(raw) {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Enter your personal Gmail address.', field: 'email' };
  }
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 254 || CONTROL_CHAR_RE.test(trimmed)) {
    return { ok: false, error: 'Enter a valid Gmail address.', field: 'email' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) {
    return { ok: false, error: 'Enter a valid email like name@gmail.com.', field: 'email' };
  }
  return { ok: true, email: trimmed };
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
