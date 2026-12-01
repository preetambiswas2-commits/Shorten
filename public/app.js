import { createFluidField } from '/fluid.js';
import { renderQrSvg } from '/qr.js';
import { createSignalVisualizer } from '/signal-viz.js';

const RECENT_STORAGE_KEY = 'shorten-recent-links';
const MAX_RECENT_LINKS = 12;

const form = document.getElementById('shorten-form');
const targetInput = document.getElementById('target-url');
const slugInput = document.getElementById('custom-slug');
const expiresSelect = document.getElementById('expires-in');
const submitBtn = document.getElementById('submit-btn');
const submitLabel = document.getElementById('submit-label');
const originPrefix = document.getElementById('origin-prefix');
const errorBanner = document.getElementById('form-error');
const errorText = document.getElementById('form-error-text');
const resultCard = document.getElementById('result-card');
const resultShortLink = document.getElementById('result-short-link');
const resultTargetUrl = document.getElementById('result-target-url');
const resultExpiry = document.getElementById('result-expiry');
const copyResultBtn = document.getElementById('copy-result-btn');
const copyResultLabel = document.getElementById('copy-result-label');
const downloadQrBtn = document.getElementById('download-qr-btn');
const copyStatus = document.getElementById('copy-status');
const qrPreview = document.getElementById('qr-preview');

const recentHeading = document.getElementById('recent-heading');
const vaultScopeNote = document.getElementById('vault-scope-note');
const claimLinksBtn = document.getElementById('claim-links-btn');
const recentList = document.getElementById('recent-list');
const telemetryNavBtn = document.getElementById('telemetry-nav-btn');
const telemetryNavCount = document.getElementById('telemetry-nav-count');
const vaultTelemetryLink = document.getElementById('vault-telemetry-link');
const footerStatsLink = document.getElementById('footer-stats-link');
const heroStatsSpec = document.getElementById('hero-stats-spec');

const fluidCanvas = document.getElementById('fluid-canvas');
const signalCanvas = document.getElementById('signal-canvas');
const signalSourceLabel = document.getElementById('signal-source-label');
const signalTargetLabel = document.getElementById('signal-target-label');

const accountBtn = document.getElementById('account-btn');
const accountAvatar = document.getElementById('account-avatar');
const accountLabel = document.getElementById('account-label');
const accountDialog = document.getElementById('account-dialog');
const closeAccountDialog = document.getElementById('close-account-dialog');
const dialogSignedOut = document.getElementById('dialog-signed-out');
const dialogSignedIn = document.getElementById('dialog-signed-in');
const oauthModeNote = document.getElementById('oauth-mode-note');
const googleOauthSection = document.getElementById('google-oauth-section');
const localGmailForm = document.getElementById('local-gmail-form');
const gmailInput = document.getElementById('gmail-address-input');
const gmailError = document.getElementById('gmail-error');
const gmailErrorText = document.getElementById('gmail-error-text');
const dialogUserBadge = document.getElementById('dialog-user-badge');
const dialogUserName = document.getElementById('dialog-user-name');
const dialogUserEmail = document.getElementById('dialog-user-email');
const dialogUserProvider = document.getElementById('dialog-user-provider');
const logoutBtn = document.getElementById('logout-btn');

const reducedMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const fluid = createFluidField(fluidCanvas);
const signalViz = createSignalVisualizer(signalCanvas);

let activeResult = null;
let activeQrSvg = '';
let copyResetTimer = null;
let currentAuth = { authenticated: false, oauthConfigured: false, user: null };

function isReducedMotion() {
  return Boolean(reducedMotionQuery && reducedMotionQuery.matches);
}

function replayAnimationClass(element, className) {
  if (!element || isReducedMotion()) return;
  element.classList.remove(className);
  void element.offsetWidth;
  element.classList.add(className);
}

function spawnButtonRipple(button, event) {
  if (!button || isReducedMotion() || typeof button.animate !== 'function') return;
  const rect = button.getBoundingClientRect();
  const hasPointer = event && event.clientX > 0 && event.clientY > 0;
  const x = hasPointer ? event.clientX - rect.left : rect.width * 0.5;
  const y = hasPointer ? event.clientY - rect.top : rect.height * 0.5;

  const ripple = document.createElement('span');
  ripple.className = 'btn-ripple';
  button.appendChild(ripple);

  const anim = ripple.animate(
    [
      { transform: `translate(${x}px, ${y}px) scale(0)`, opacity: 0.48 },
      { transform: `translate(${x}px, ${y}px) scale(16)`, opacity: 0 },
    ],
    { duration: 540, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
  );
  anim.onfinish = () => ripple.remove();
}

function triggerElementPulse(element, kind = 'accent') {
  if (!element) {
    fluid.triggerPulse(undefined, undefined, kind);
    return;
  }
  const rect = element.getBoundingClientRect();
  fluid.triggerPulse(rect.left + rect.width * 0.5, rect.top + rect.height * 0.5, kind);
}

function createMailIconSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '15');
  svg.setAttribute('height', '15');
  svg.setAttribute('viewBox', '0 0 18 18');
  svg.setAttribute('fill', 'none');

  const rect = document.createElementNS(ns, 'rect');
  rect.setAttribute('x', '2.2');
  rect.setAttribute('y', '3.8');
  rect.setAttribute('width', '13.6');
  rect.setAttribute('height', '10.4');
  rect.setAttribute('rx', '2.2');
  rect.setAttribute('stroke', 'currentColor');
  rect.setAttribute('stroke-width', '1.6');

  const flap = document.createElementNS(ns, 'path');
  flap.setAttribute('d', 'M3 5l6 4.6L15 5');
  flap.setAttribute('stroke', 'currentColor');
  flap.setAttribute('stroke-width', '1.6');
  flap.setAttribute('stroke-linecap', 'round');
  flap.setAttribute('stroke-linejoin', 'round');

  svg.append(rect, flap);
  return svg;
}

function updateSignalStatus() {
  const rawUrl = targetInput.value.trim();
  const slug = slugInput.value.trim();
  const predictedShortLen = originPrefix.textContent.length + (slug ? slug.length : 7);

  if (rawUrl) {
    let sourceLabel = `${rawUrl.length} characters typed`;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.hostname) sourceLabel = `${parsed.hostname} (${rawUrl.length} letters)`;
    } catch {
      // keep character count while typing incomplete URL
    }
    signalSourceLabel.textContent = sourceLabel;
    const act = Math.min(1, 0.25 + rawUrl.length / 110);
    const ratio = rawUrl.length > predictedShortLen
      ? Math.max(0.08, (rawUrl.length - predictedShortLen) / rawUrl.length)
      : 0.12;
    signalViz.setState({
      inputLabel: rawUrl,
      outputLabel: slug ? `/${slug}` : '/a9x4k2m',
      ratio,
      active: act,
    });
    fluid.setEnergy(act * 0.7);
  } else {
    signalSourceLabel.textContent = 'See your link shrink';
    signalViz.setState({
      inputLabel: 'https://example.com/summer-event-invitation',
      outputLabel: slug ? `/${slug}` : '/summer',
      ratio: 0,
      active: 0.15,
    });
    fluid.setEnergy(0);
  }

  signalTargetLabel.textContent = slug ? `/${slug}` : 'QR code included';
}

const EXPIRY_DATE_FORMATTER = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

function formatExpiryLabel(expiresAt) {
  if (!expiresAt) return 'Does not expire';
  if (expiresAt <= Date.now()) return 'Expired';
  return `Expires ${EXPIRY_DATE_FORMATTER.format(new Date(expiresAt))}`;
}

function loadRecentLinks() {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveRecentLinks(items) {
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_RECENT_LINKS)));
  } catch {
    // Ignore storage failures
  }
}

async function copyText(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  const helper = document.createElement('textarea');
  helper.value = text;
  helper.setAttribute('readonly', '');
  helper.className = 'sr-only';
  document.body.appendChild(helper);
  helper.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  document.body.removeChild(helper);
  return copied;
}

function showError(message, field = null) {
  targetInput.removeAttribute('aria-invalid');
  slugInput.removeAttribute('aria-invalid');
  slugInput.closest('.slug-input-wrap')?.classList.remove('has-error');

  errorText.textContent = message;
  errorBanner.hidden = false;
  replayAnimationClass(errorBanner, 'is-entering');
  signalViz.burst('error');
  triggerElementPulse(errorBanner, 'error');

  if (field === 'target_url') {
    targetInput.setAttribute('aria-invalid', 'true');
    targetInput.focus();
  } else if (field === 'slug') {
    slugInput.setAttribute('aria-invalid', 'true');
    slugInput.closest('.slug-input-wrap')?.classList.add('has-error');
    slugInput.focus();
  }
}

function clearError() {
  errorBanner.hidden = true;
  errorBanner.classList.remove('is-entering');
  errorText.textContent = '';
  targetInput.removeAttribute('aria-invalid');
  slugInput.removeAttribute('aria-invalid');
  slugInput.closest('.slug-input-wrap')?.classList.remove('has-error');
}

function mountQrSvg(svgMarkup) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgMarkup, 'image/svg+xml');
  const svgEl = doc.documentElement;
  if (svgEl && svgEl.nodeName.toLowerCase() === 'svg') {
    qrPreview.replaceChildren(document.importNode(svgEl, true));
  }
}

function renderResult(item, rawInputLength) {
  activeResult = item;
  resultShortLink.href = item.short_url;
  resultShortLink.textContent = item.short_url;
  resultTargetUrl.textContent = item.target_url;
  resultTargetUrl.title = item.target_url;
  resultExpiry.textContent = formatExpiryLabel(item.expires_at);

  activeQrSvg = renderQrSvg(item.short_url, {
    margin: 4,
    label: `QR code for ${item.short_url}`,
  });
  mountQrSvg(activeQrSvg);

  copyResultBtn.classList.remove('is-copied');
  copyResultLabel.textContent = 'Copy link';
  resultCard.hidden = false;
  replayAnimationClass(resultCard, 'is-entering');

  signalSourceLabel.textContent = `Shortened from ${rawInputLength} characters`;
  signalTargetLabel.textContent = `/${item.slug} (${item.slug.length} characters)`;
  const ratio = rawInputLength > item.short_url.length
    ? Math.max(0.1, (rawInputLength - item.short_url.length) / rawInputLength)
    : 0.25;
  signalViz.setState({
    inputLabel: item.target_url,
    outputLabel: `/${item.slug}`,
    ratio,
    active: 0.85,
  });
  signalViz.burst('accent');
  triggerElementPulse(resultCard, 'accent');
}

function buildEmptyState() {
  const empty = document.createElement('p');
  empty.className = 'recent-empty';

  const svgNs = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(svgNs, 'svg');
  icon.setAttribute('class', 'recent-empty-glyph');
  icon.setAttribute('width', '22');
  icon.setAttribute('height', '22');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('fill', 'none');
  icon.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS(svgNs, 'path');
  path.setAttribute(
    'd',
    'M10 13.5a4.5 4.5 0 0 0 6.4.4l2.1-2.1a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2M14 10.5a4.5 4.5 0 0 0-6.4-.4L5.5 12.2a4.5 4.5 0 0 0 6.4 6.4l1.1-1.1'
  );
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.8');
  path.setAttribute('stroke-linecap', 'round');
  icon.appendChild(path);

  const label = document.createElement('span');
  label.textContent = currentAuth.user
    ? `Shorten a custom or regular link to save it under ${currentAuth.user.email} and unlock click stats.`
    : 'Your short links appear here so you can copy or remove them anytime.';

  empty.append(icon, label);
  return empty;
}

function renderAccountUi(auth) {
  currentAuth = auth;
  const user = auth.user;
  const signedIn = Boolean(user);

  if (telemetryNavBtn) telemetryNavBtn.hidden = !signedIn;
  if (vaultTelemetryLink) vaultTelemetryLink.hidden = !signedIn;
  if (footerStatsLink) footerStatsLink.hidden = !signedIn;
  if (heroStatsSpec) heroStatsSpec.hidden = !signedIn;

  if (user) {
    const initial = (user.email || 'G')[0].toUpperCase();
    accountAvatar.textContent = initial;
    accountAvatar.classList.add('is-signed-in');
    accountLabel.textContent = user.email;

    recentHeading.textContent = 'Your Gmail links';
    vaultScopeNote.textContent = `Saved to ${user.email}`;

    dialogSignedOut.hidden = true;
    dialogSignedIn.hidden = false;
    dialogUserBadge.textContent = initial;
    dialogUserName.textContent = user.name || user.email.split('@')[0];
    dialogUserEmail.textContent = user.email;
    dialogUserProvider.textContent =
      user.provider === 'google' ? 'Signed in with Google' : 'Saved with your Gmail address';
  } else {
    telemetryNavCount.hidden = true;
    accountAvatar.classList.remove('is-signed-in');
    accountAvatar.replaceChildren(createMailIconSvg());
    accountLabel.textContent = 'Connect Gmail';

    recentHeading.textContent = 'Your saved links';
    vaultScopeNote.textContent = 'Saved here in this browser';

    dialogSignedOut.hidden = false;
    dialogSignedIn.hidden = true;
    if (auth.oauthConfigured) {
      googleOauthSection.hidden = false;
      localGmailForm.hidden = true;
      oauthModeNote.textContent =
        'Sign in with Google to save your custom links and unlock Link Stats (clicks and where visitors came from).';
    } else {
      googleOauthSection.hidden = true;
      localGmailForm.hidden = false;
      oauthModeNote.textContent =
        'Enter your Gmail address below to save your custom links and unlock Link Stats (clicks and where visitors came from).';
    }
  }
}

function safeHttpUrl(raw) {
  try {
    const parsed = new URL(String(raw || ''), window.location.origin);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : '/';
  } catch {
    return '/';
  }
}

function renderVaultList(items, highlightSlug = null) {
  recentList.replaceChildren();
  const signedIn = Boolean(currentAuth.user);

  if (!items.length) {
    telemetryNavCount.hidden = true;
    claimLinksBtn.hidden = true;
    recentList.appendChild(buildEmptyState());
    return;
  }

  if (signedIn) {
    telemetryNavCount.textContent = String(items.length);
    telemetryNavCount.hidden = false;
  } else {
    telemetryNavCount.hidden = true;
  }

  const hasUnclaimedLocal = Boolean(
    signedIn && items.some((entry) => entry.claimable)
  );
  claimLinksBtn.hidden = !hasUnclaimedLocal;

  for (const item of items) {
    const row = document.createElement('article');
    row.className = 'recent-item';
    if (highlightSlug && item.slug.toLowerCase() === highlightSlug.toLowerCase() && !isReducedMotion()) {
      row.classList.add('is-entering');
    }

    const info = document.createElement('div');
    info.className = 'recent-info';

    const topRow = document.createElement('div');
    topRow.className = 'recent-title-line';

    const safeShortHref = safeHttpUrl(item.short_url);
    const link = document.createElement('a');
    link.className = 'recent-short';
    link.href = safeShortHref;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = item.short_url;
    link.addEventListener('click', () => {
      setTimeout(() => refreshVaultAndAuth(), 850);
    });

    topRow.append(link);
    if (signedIn) {
      const hits = Number(item.redirects || 0);
      const hitPill = document.createElement('span');
      hitPill.className = item.status === 'expired' ? 'hit-pill hit-pill-expired' : 'hit-pill';
      hitPill.textContent = item.status === 'expired'
        ? `Expired · ${hits} ${hits === 1 ? 'click' : 'clicks'}`
        : `${hits} ${hits === 1 ? 'click' : 'clicks'}`;
      topRow.appendChild(hitPill);
    }

    const target = document.createElement('p');
    target.className = 'recent-target';
    target.textContent = item.target_url;
    target.title = item.target_url;

    const expiry = document.createElement('p');
    expiry.className = 'recent-expiry';
    expiry.textContent = formatExpiryLabel(item.expires_at);

    info.append(topRow, target, expiry);

    const actions = document.createElement('div');
    actions.className = 'recent-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn-row';
    copyBtn.textContent = 'Copy';
    copyBtn.setAttribute('aria-label', `Copy ${item.short_url}`);
    copyBtn.addEventListener('click', async () => {
      const ok = await copyText(item.short_url);
      copyBtn.textContent = ok ? 'Copied' : 'Copy failed';
      setTimeout(() => {
        copyBtn.textContent = 'Copy';
      }, 1600);
    });

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn-row';
    removeBtn.textContent = 'Remove';
    removeBtn.setAttribute('aria-label', `Remove ${item.slug} from vault`);
    removeBtn.addEventListener('click', () => {
      const commitRemoval = async () => {
        if (currentAuth.user && item.owner_email?.toLowerCase() === currentAuth.user.email.toLowerCase()) {
          await fetch(`/api/links/${encodeURIComponent(item.slug)}`, { method: 'DELETE' }).catch(() => {});
        }
        const remaining = loadRecentLinks().filter((entry) => entry.slug !== item.slug);
        saveRecentLinks(remaining);
        await refreshVaultAndAuth();
      };
      if (isReducedMotion()) {
        commitRemoval();
        return;
      }
      removeBtn.disabled = true;
      row.classList.add('is-removing');
      setTimeout(commitRemoval, 210);
    });

    actions.append(copyBtn);
    if (signedIn) {
      const inspectLink = document.createElement('a');
      inspectLink.className = 'btn-row btn-row-link';
      inspectLink.href = '/telemetry';
      inspectLink.textContent = 'Stats';
      inspectLink.setAttribute('aria-label', `See click stats for ${item.slug}`);
      actions.appendChild(inspectLink);
    }
    actions.appendChild(removeBtn);
    row.append(info, actions);
    recentList.appendChild(row);
  }
}

async function refreshVaultAndAuth(highlightSlug = null) {
  const localItems = loadRecentLinks();
  const localSlugs = localItems.map((item) => item?.slug).filter(Boolean);

  try {
    const [meRes, linksRes] = await Promise.all([
      fetch('/api/me'),
      fetch(`/api/links${localSlugs.length ? `?slugs=${encodeURIComponent(localSlugs.join(','))}` : ''}`),
    ]);

    if (meRes.ok) {
      const meData = await meRes.json();
      if (meData.shareOrigin) {
        originPrefix.textContent = `${meData.shareOrigin.replace(/^https?:\/\//, '')}/`;
      }
      renderAccountUi(meData);
    }
    if (linksRes.ok) {
      const linksData = await linksRes.json();
      if (linksData.base_origin) {
        originPrefix.textContent = `${linksData.base_origin.replace(/^https?:\/\//, '')}/`;
      }
      renderVaultList(linksData.links || [], highlightSlug);
      return;
    }
  } catch {
    // Graceful fallback to local browser history if offline
  }

  renderVaultList(localItems, highlightSlug);
}

async function handleSubmit(event) {
  event.preventDefault();
  clearError();

  const rawUrl = targetInput.value.trim();
  if (!rawUrl) {
    showError('Enter a URL to shorten.', 'target_url');
    return;
  }

  submitBtn.disabled = true;
  submitBtn.setAttribute('aria-busy', 'true');
  submitLabel.textContent = 'Shortening...';
  triggerElementPulse(submitBtn, 'accent');

  try {
    const response = await fetch('/api/links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target_url: rawUrl,
        slug: slugInput.value.trim(),
        expires_in: expiresSelect.value,
      }),
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      showError(payload.error || 'Could not shorten this link. Check your input and try again.', payload.field || null);
      return;
    }

    renderResult(payload, rawUrl.length);
    const updated = [
      payload,
      ...loadRecentLinks().filter((item) => item.slug.toLowerCase() !== payload.slug.toLowerCase()),
    ];
    saveRecentLinks(updated);
    await refreshVaultAndAuth(payload.slug);
    slugInput.value = '';
  } catch {
    showError('Could not reach the server. Check your connection and try again.');
  } finally {
    submitBtn.disabled = false;
    submitBtn.removeAttribute('aria-busy');
    submitLabel.textContent = 'Shorten link';
  }
}

originPrefix.textContent = `${window.location.host}/`;
const initialTheme = window.__shortenTheme?.get() || 'dark';
fluid.setTheme(initialTheme);
signalViz.setTheme(initialTheme);
window.__shortenTheme?.subscribe((nextTheme) => {
  fluid.setTheme(nextTheme);
  signalViz.setTheme(nextTheme);
});
updateSignalStatus();
refreshVaultAndAuth();

targetInput.addEventListener('input', updateSignalStatus);
slugInput.addEventListener('input', updateSignalStatus);
submitBtn.addEventListener('click', (event) => spawnButtonRipple(submitBtn, event));
form.addEventListener('submit', handleSubmit);

resultShortLink.addEventListener('click', () => {
  setTimeout(() => refreshVaultAndAuth(), 850);
});

copyResultBtn.addEventListener('click', async () => {
  if (!activeResult) return;
  const ok = await copyText(activeResult.short_url);
  clearTimeout(copyResetTimer);
  copyResultBtn.classList.toggle('is-copied', ok);
  copyResultLabel.textContent = ok ? 'Copied' : 'Copy failed';
  copyStatus.textContent = ok ? `Copied ${activeResult.short_url}` : 'Clipboard copy unavailable';
  copyResetTimer = setTimeout(() => {
    copyResultBtn.classList.remove('is-copied');
    copyResultLabel.textContent = 'Copy link';
    copyStatus.textContent = '';
  }, 1800);
});

downloadQrBtn.addEventListener('click', () => {
  if (!activeResult || !activeQrSvg) return;
  const blob = new Blob([activeQrSvg], { type: 'image/svg+xml;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = `${activeResult.slug}-qr.svg`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(objectUrl);
});

accountBtn.addEventListener('click', () => {
  accountBtn.setAttribute('aria-expanded', 'true');
  gmailError.hidden = true;
  accountDialog.showModal();
  if (!currentAuth.authenticated && !currentAuth.oauthConfigured) {
    gmailInput?.focus();
  }
});

closeAccountDialog.addEventListener('click', () => accountDialog.close());
accountDialog.addEventListener('close', () => {
  accountBtn.setAttribute('aria-expanded', 'false');
  accountBtn.focus();
});

localGmailForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  gmailError.hidden = true;
  const email = gmailInput.value.trim();
  try {
    const res = await fetch('/auth/local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      gmailErrorText.textContent = payload.error || 'Could not connect Gmail.';
      gmailError.hidden = false;
      gmailInput.focus();
      return;
    }
    accountDialog.close();
    triggerElementPulse(accountBtn, 'accent');
    await refreshVaultAndAuth();
  } catch {
    gmailErrorText.textContent = 'Connection error. Try again.';
    gmailError.hidden = false;
  }
});

logoutBtn?.addEventListener('click', async () => {
  await fetch('/auth/logout', { method: 'POST' }).catch(() => {});
  accountDialog.close();
  await refreshVaultAndAuth();
});

claimLinksBtn?.addEventListener('click', async () => {
  const slugs = loadRecentLinks().map((item) => item?.slug).filter(Boolean);
  if (!slugs.length) return;
  claimLinksBtn.disabled = true;
  try {
    await fetch('/api/links/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slugs }),
    });
    await refreshVaultAndAuth();
  } finally {
    claimLinksBtn.disabled = false;
  }
});
