import crypto from 'node:crypto';

export const SESSION_COOKIE_NAME = 'shorten_session';
export const OAUTH_STATE_COOKIE_NAME = 'shorten_oauth_state';
export const ANON_CLAIM_COOKIE_NAME = 'shorten_anon';
const DEFAULT_TTL_SEC = 60 * 60 * 24 * 7;
const MAX_COOKIE_HEADER_BYTES = 8192;
const MAX_COOKIE_PAIRS = 50;
const MAX_ANON_CLAIM_SLUGS = 32;

/** Parse HTTP Cookie header into key/value strings safely without prototype pollution. */
export function parseCookies(headerValue) {
  const out = Object.create(null);
  if (typeof headerValue !== 'string' || !headerValue.trim() || headerValue.length > MAX_COOKIE_HEADER_BYTES) {
    return out;
  }
  let count = 0;
  for (const part of headerValue.split(';')) {
    if (++count > MAX_COOKIE_PAIRS) break;
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const rawVal = part.slice(eq + 1).trim();
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

function signToken(payloadObj, secret) {
  const encoded = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token, secret, nowMs = Date.now()) {
  if (typeof token !== 'string' || token.length > 4096) return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
  const encoded = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!encoded || !sig) return null;

  const expected = crypto.createHmac('sha256', secret).update(encoded).digest();
  let actual;
  try {
    actual = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.exp !== 'number' || !Number.isFinite(parsed.exp) || parsed.exp <= nowMs) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Format a Set-Cookie header string cleanly. */
export function formatCookie(name, value, { maxAge = DEFAULT_TTL_SEC, path = '/', secure = false } = {}) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${path}`,
    `Max-Age=${Math.max(0, Math.floor(maxAge))}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/** Create signed session and OAuth state helpers scoped to a secret. */
// shortcut: defaults to ephemeral random secret if SESSION_SECRET is unset; set SESSION_SECRET for persistent logins across restarts
export function createAuthManager({
  sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  googleClientId = process.env.GOOGLE_CLIENT_ID || '',
  googleClientSecret = process.env.GOOGLE_CLIENT_SECRET || '',
  allowedGmail = process.env.ALLOWED_GMAIL || '',
  ttlSeconds = DEFAULT_TTL_SEC,
} = {}) {
  const oauthConfigured = Boolean(googleClientId && googleClientSecret);
  const allowSet = new Set(
    String(allowedGmail || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );

  function isEmailAllowed(email) {
    if (!allowSet.size) return true;
    return allowSet.has(String(email || '').trim().toLowerCase());
  }

  function createSessionCookie(user, { secure = false, nowMs = Date.now() } = {}) {
    const payload = {
      email: String(user.email).trim().toLowerCase(),
      name: String(user.name || user.email.split('@')[0]).slice(0, 80),
      provider: user.provider === 'google' ? 'google' : 'local',
      iat: nowMs,
      exp: nowMs + ttlSeconds * 1000,
    };
    const token = signToken(payload, sessionSecret);
    return {
      payload,
      cookie: formatCookie(SESSION_COOKIE_NAME, token, { maxAge: ttlSeconds, path: '/', secure }),
    };
  }

  function readSession(req, nowMs = Date.now()) {
    const cookies = parseCookies(req.headers?.cookie || '');
    const raw = cookies[SESSION_COOKIE_NAME];
    if (!raw) return null;
    const data = verifyToken(raw, sessionSecret, nowMs);
    if (!data || typeof data.email !== 'string' || data.email.length > 254) return null;
    if (!isEmailAllowed(data.email)) return null;
    return {
      email: data.email,
      name: data.name || data.email.split('@')[0],
      provider: data.provider === 'google' ? 'google' : 'local',
    };
  }

  function clearSessionCookie({ secure = false } = {}) {
    return formatCookie(SESSION_COOKIE_NAME, '', { maxAge: 0, path: '/', secure });
  }

  function readAnonClaimSlugs(req, nowMs = Date.now()) {
    const cookies = parseCookies(req.headers?.cookie || '');
    const raw = cookies[ANON_CLAIM_COOKIE_NAME];
    if (!raw) return [];
    const data = verifyToken(raw, sessionSecret, nowMs);
    if (!data || !Array.isArray(data.slugs)) return [];
    return data.slugs
      .map((s) => String(s || '').trim())
      .filter((s) => /^[a-zA-Z0-9_-]{3,32}$/.test(s))
      .slice(0, MAX_ANON_CLAIM_SLUGS);
  }

  function appendAnonClaimCookie(req, slug, { secure = false, nowMs = Date.now() } = {}) {
    const existing = readAnonClaimSlugs(req, nowMs).filter(
      (s) => s.toLowerCase() !== String(slug).toLowerCase()
    );
    const nextSlugs = [slug, ...existing].slice(0, MAX_ANON_CLAIM_SLUGS);
    const token = signToken({ slugs: nextSlugs, exp: nowMs + ttlSeconds * 1000 }, sessionSecret);
    return formatCookie(ANON_CLAIM_COOKIE_NAME, token, { maxAge: ttlSeconds, path: '/', secure });
  }

  function clearAnonClaimCookie({ secure = false } = {}) {
    return formatCookie(ANON_CLAIM_COOKIE_NAME, '', { maxAge: 0, path: '/', secure });
  }

  function createOAuthStateCookie({ secure = false, nowMs = Date.now() } = {}) {
    const nonce = crypto.randomBytes(24).toString('hex');
    const token = signToken({ nonce, exp: nowMs + 600_000 }, sessionSecret);
    return {
      nonce,
      cookie: formatCookie(OAUTH_STATE_COOKIE_NAME, token, { maxAge: 600, path: '/auth', secure }),
    };
  }

  function verifyOAuthState(req, returnedState, nowMs = Date.now()) {
    if (typeof returnedState !== 'string' || !returnedState) return false;
    const cookies = parseCookies(req.headers?.cookie || '');
    const raw = cookies[OAUTH_STATE_COOKIE_NAME];
    const data = verifyToken(raw, sessionSecret, nowMs);
    if (!data || typeof data.nonce !== 'string') return false;
    const a = Buffer.from(data.nonce, 'utf8');
    const b = Buffer.from(returnedState, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  function clearOAuthStateCookie({ secure = false } = {}) {
    return formatCookie(OAUTH_STATE_COOKIE_NAME, '', { maxAge: 0, path: '/auth', secure });
  }

  function buildGoogleAuthUrl({ redirectUri, state }) {
    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', googleClientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', 'openid email profile');
    authUrl.searchParams.set('prompt', 'select_account');
    authUrl.searchParams.set('state', state);
    return authUrl.toString();
  }

  async function exchangeGoogleCode({ code, redirectUri }) {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({
        code,
        client_id: googleClientId,
        client_secret: googleClientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenRes.ok) {
      throw new Error('Failed to exchange authorization code with Google.');
    }
    const tokenData = await tokenRes.json();
    if (!tokenData.access_token) {
      throw new Error('Missing access token from Google.');
    }

    const userRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!userRes.ok) {
      throw new Error('Failed to fetch Google user profile.');
    }
    const profile = await userRes.json();
    if (!profile.email || profile.email_verified !== true) {
      throw new Error('Google account email is missing or unverified.');
    }
    return {
      email: String(profile.email).trim().toLowerCase(),
      name: String(profile.name || profile.given_name || profile.email.split('@')[0]),
      provider: 'google',
    };
  }

  return {
    oauthConfigured,
    isEmailAllowed,
    createSessionCookie,
    readSession,
    clearSessionCookie,
    readAnonClaimSlugs,
    appendAnonClaimCookie,
    clearAnonClaimCookie,
    createOAuthStateCookie,
    verifyOAuthState,
    clearOAuthStateCookie,
    buildGoogleAuthUrl,
    exchangeGoogleCode,
  };
}
