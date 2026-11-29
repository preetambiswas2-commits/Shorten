import { renderQrSvg } from '/qr.js';

const THEME_STORAGE_KEY = 'shorten-theme';
const RECENT_STORAGE_KEY = 'shorten-recent-links';
const MAX_RECENT_LINKS = 8;

const form = document.getElementById('shorten-form');
const targetInput = document.getElementById('target-url');
const slugInput = document.getElementById('custom-slug');
const expiresSelect = document.getElementById('expires-in');
const submitBtn = document.getElementById('submit-btn');
const originPrefix = document.getElementById('origin-prefix');
const errorBanner = document.getElementById('form-error');
const errorText = document.getElementById('form-error-text');
const resultCard = document.getElementById('result-card');
const resultShortLink = document.getElementById('result-short-link');
const resultTargetUrl = document.getElementById('result-target-url');
const resultExpiry = document.getElementById('result-expiry');
const copyResultBtn = document.getElementById('copy-result-btn');
const downloadQrBtn = document.getElementById('download-qr-btn');
const copyStatus = document.getElementById('copy-status');
const qrPreview = document.getElementById('qr-preview');
const recentList = document.getElementById('recent-list');
const themeToggle = document.getElementById('theme-toggle');
const themeLabel = document.getElementById('theme-label');

let activeResult = null;
let activeQrSvg = '';
let copyResetTimer = null;

function syncThemeUi() {
  const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  const isDark = current === 'dark';
  themeToggle.setAttribute('aria-pressed', String(isDark));
  themeLabel.textContent = isDark ? 'Light theme' : 'Dark theme';
}

function toggleTheme() {
  const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // Ignore storage quota or privacy restrictions
  }
  syncThemeUi();
}

function formatExpiryLabel(expiresAt) {
  if (!expiresAt) return 'Does not expire';
  if (expiresAt <= Date.now()) return 'Expired';
  const formatted = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(expiresAt));
  return `Expires ${formatted}`;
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

function renderResult(item) {
  activeResult = item;
  resultShortLink.href = item.short_url;
  resultShortLink.textContent = item.short_url;
  resultTargetUrl.textContent = item.target_url;
  resultTargetUrl.title = item.target_url;
  resultExpiry.textContent = formatExpiryLabel(item.expires_at);

  activeQrSvg = renderQrSvg(item.short_url, {
    margin: 2,
    label: `QR code for ${item.short_url}`,
  });
  mountQrSvg(activeQrSvg);

  copyResultBtn.textContent = 'Copy link';
  resultCard.hidden = false;
}

function renderRecentLinks() {
  const items = loadRecentLinks();
  recentList.replaceChildren();

  if (!items.length) {
    const empty = document.createElement('p');
    empty.className = 'recent-empty';
    empty.textContent = 'Links you shorten in this browser appear here so you can copy them again.';
    recentList.appendChild(empty);
    return;
  }

  for (const item of items) {
    const row = document.createElement('article');
    row.className = 'recent-item';

    const info = document.createElement('div');
    info.className = 'recent-info';

    const link = document.createElement('a');
    link.className = 'recent-short';
    link.href = item.short_url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = item.short_url;

    const target = document.createElement('p');
    target.className = 'recent-target';
    target.textContent = item.target_url;
    target.title = item.target_url;

    const expiry = document.createElement('p');
    expiry.className = 'recent-expiry';
    expiry.textContent = formatExpiryLabel(item.expires_at);

    info.append(link, target, expiry);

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
    removeBtn.setAttribute('aria-label', `Remove ${item.slug} from recent links`);
    removeBtn.addEventListener('click', () => {
      const remaining = loadRecentLinks().filter((entry) => entry.slug !== item.slug);
      saveRecentLinks(remaining);
      renderRecentLinks();
    });

    actions.append(copyBtn, removeBtn);
    row.append(info, actions);
    recentList.appendChild(row);
  }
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
  submitBtn.textContent = 'Shortening...';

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

    renderResult(payload);
    const updated = [
      payload,
      ...loadRecentLinks().filter((item) => item.slug.toLowerCase() !== payload.slug.toLowerCase()),
    ];
    saveRecentLinks(updated);
    renderRecentLinks();
    slugInput.value = '';
  } catch {
    showError('Could not reach the server. Check your connection and try again.');
  } finally {
    submitBtn.disabled = false;
    submitBtn.removeAttribute('aria-busy');
    submitBtn.textContent = 'Shorten link';
  }
}

originPrefix.textContent = `${window.location.host}/`;
syncThemeUi();
renderRecentLinks();

themeToggle.addEventListener('click', toggleTheme);
form.addEventListener('submit', handleSubmit);

copyResultBtn.addEventListener('click', async () => {
  if (!activeResult) return;
  const ok = await copyText(activeResult.short_url);
  clearTimeout(copyResetTimer);
  copyResultBtn.textContent = ok ? 'Copied' : 'Copy failed';
  copyStatus.textContent = ok ? `Copied ${activeResult.short_url}` : 'Clipboard copy unavailable';
  copyResetTimer = setTimeout(() => {
    copyResultBtn.textContent = 'Copy link';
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
