import { createFluidField } from '/fluid.js';

const fluidCanvas = document.getElementById('fluid-canvas');
const fluid = createFluidField(fluidCanvas);

const telemetryNavBtn = document.getElementById('telemetry-nav-btn');
const footerStatsLink = document.getElementById('footer-stats-link');
const telemetryControls = document.getElementById('telemetry-controls');
const telemetryGate = document.getElementById('telemetry-gate');
const gateGoogleSection = document.getElementById('gate-google-section');
const gateGmailForm = document.getElementById('gate-gmail-form');
const gateGmailInput = document.getElementById('gate-gmail-input');
const gateGmailError = document.getElementById('gate-gmail-error');
const gateGmailErrorText = document.getElementById('gate-gmail-error-text');
const telemetryDashboard = document.getElementById('telemetry-dashboard');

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

const scopeText = document.getElementById('telemetry-scope-text');
const errorBanner = document.getElementById('telemetry-error');
const refreshBtn = document.getElementById('refresh-telemetry-btn');
const windowBtns = Array.from(document.querySelectorAll('.window-btn'));

const kpiTotalLinks = document.getElementById('kpi-total-links');
const kpiActiveLinks = document.getElementById('kpi-active-links');
const kpiTotalRedirects = document.getElementById('kpi-total-redirects');
const kpiWindowEvents = document.getElementById('kpi-window-events');

const sankeyCanvas = document.getElementById('orbital-flow-canvas');
const sankeyEmptyNote = document.getElementById('orbital-empty-note');
const topologyInspector = document.getElementById('topology-inspector');
const activityCanvas = document.getElementById('velocity-chart-canvas');
const velocityReadout = document.getElementById('velocity-readout');

const deviceBars = document.getElementById('device-bars');
const referrerBars = document.getElementById('referrer-bars');
const eventFeed = document.getElementById('event-feed');
const linksList = document.getElementById('telemetry-links-list');

const reducedMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
let reducedMotion = Boolean(reducedMotionQuery && reducedMotionQuery.matches);
let activeWindow = '24h';
let lastSnapshot = null;
let lastDataSignature = '';
let lastAuthState = { authenticated: false, oauthConfigured: false, user: null };

const REL_DATE_FORMATTER = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const BUCKET_7D_FORMATTER = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric' });
const BUCKET_SHORT_FORMATTER = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function computeSnapshotSignature(data, windowKey) {
  const s = data.summary || {};
  const topEvent = data.recentEvents?.[0]?.id || 0;
  const linksKey = (data.links || []).map((l) => `${l.slug}:${l.redirects}:${l.status}`).join(',');
  return `${windowKey}|${s.totalLinks}|${s.activeLinks}|${s.totalRedirects}|${s.eventsInWindow}|${topEvent}|${linksKey}`;
}

function animateCounter(el, targetVal) {
  const target = Number(targetVal) || 0;
  const start = Number(el.dataset.val || el.textContent || 0) || 0;
  el.dataset.val = String(target);
  if (reducedMotion || start === target) {
    el.textContent = String(target);
    return;
  }
  const t0 = performance.now();
  const dur = 520;
  function step(now) {
    const p = Math.min(1, (now - t0) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = String(Math.round(start + (target - start) * eased));
    if (p < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

function formatRelativeTime(ts) {
  if (!ts) return 'No clicks yet';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return REL_DATE_FORMATTER.format(new Date(ts));
}

function formatBucketTime(ts, windowKey) {
  const d = new Date(ts);
  if (windowKey === '7d') {
    return BUCKET_7D_FORMATTER.format(d);
  }
  return BUCKET_SHORT_FORMATTER.format(d);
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

function renderAccountState(authState) {
  lastAuthState = authState;
  const user = authState.user;
  const signedIn = Boolean(user);

  if (telemetryNavBtn) telemetryNavBtn.hidden = !signedIn;
  if (footerStatsLink) footerStatsLink.hidden = !signedIn;
  if (telemetryControls) telemetryControls.hidden = !signedIn;
  if (telemetryDashboard) telemetryDashboard.hidden = !signedIn;
  if (telemetryGate) telemetryGate.hidden = signedIn;

  if (user) {
    const initial = (user.email || 'G')[0].toUpperCase();
    accountAvatar.textContent = initial;
    accountAvatar.classList.add('is-signed-in');
    accountLabel.textContent = user.email;

    dialogSignedOut.hidden = true;
    dialogSignedIn.hidden = false;
    dialogUserBadge.textContent = initial;
    dialogUserName.textContent = user.name || user.email.split('@')[0];
    dialogUserEmail.textContent = user.email;
    dialogUserProvider.textContent =
      user.provider === 'google' ? 'Signed in with Google' : 'Saved with your Gmail address';
    scopeText.textContent = `Showing clicks and activity for custom links under ${user.email}`;
  } else {
    accountAvatar.classList.remove('is-signed-in');
    accountAvatar.replaceChildren(createMailIconSvg());
    accountLabel.textContent = 'Connect Gmail';

    dialogSignedOut.hidden = false;
    dialogSignedIn.hidden = true;
    const oauthOn = Boolean(authState.oauthConfigured);
    googleOauthSection.hidden = !oauthOn;
    localGmailForm.hidden = oauthOn;
    if (gateGoogleSection) gateGoogleSection.hidden = !oauthOn;
    if (gateGmailForm) gateGmailForm.hidden = oauthOn;
    oauthModeNote.textContent = oauthOn
      ? 'Sign in with Google so your custom links and click stats stay saved together in one private list.'
      : 'Enter your Gmail address below to unlock Link Stats for your custom links.';
    scopeText.textContent = 'Sign in with Gmail to track how many people clicked your custom links and where they came from.';
  }
}

function formatDeviceLabel(kind) {
  if (!kind || kind === 'Direct / QR') return 'Typed directly or QR';
  if (kind === 'Client / API') return 'Other app';
  if (kind === 'Created / Standby') return 'Waiting for clicks';
  return kind;
}

function roundedRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function evalCubic(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t2 * t * p3.y,
  };
}

// ---- Visualization 1: Fluid Redirect Sankey Stream (Channels -> Slugs -> Destinations) ----
const sankeyState = {
  channels: [],
  slugs: [],
  hosts: [],
  linksIn: [],
  linksOut: [],
  droplets: [],
  hoverItem: null,
  pointer: { x: -1, y: -1 },
  simTime: 0,
};

function syncSankeyData(snapshot) {
  const topLinks = (snapshot.links || []).slice(0, 6);
  sankeyEmptyNote.hidden = topLinks.length > 0;
  if (!topLinks.length) {
    sankeyState.channels = [];
    sankeyState.slugs = [];
    sankeyState.hosts = [];
    sankeyState.linksIn = [];
    sankeyState.linksOut = [];
    sankeyState.droplets = [];
    return;
  }

  const slugDevices = snapshot.slugDevices || [];
  const slugSet = new Set(topLinks.map((l) => l.slug));
  const usedChannels = new Set();
  for (const sd of slugDevices) {
    if (slugSet.has(sd.slug)) usedChannels.add(sd.device_kind);
  }
  if (!usedChannels.size) usedChannels.add('Waiting for clicks');

  const channels = Array.from(usedChannels).map((label) => ({
    kind: 'channel',
    id: label,
    label: formatDeviceLabel(label),
    total: slugDevices
      .filter((sd) => sd.device_kind === label && slugSet.has(sd.slug))
      .reduce((sum, sd) => sum + sd.count, 0),
  }));

  const hostsMap = new Map();
  for (const l of topLinks) {
    const h = l.target_host || 'External URL';
    hostsMap.set(h, (hostsMap.get(h) || 0) + (l.redirects || 0));
  }
  const hosts = Array.from(hostsMap.entries()).map(([host, total]) => ({
    kind: 'host',
    id: host,
    label: host,
    total,
  }));

  const slugs = topLinks.map((l) => ({
    kind: 'slug',
    id: l.slug,
    label: `/${l.slug}`,
    host: l.target_host || 'External URL',
    status: l.status,
    total: l.redirects || 0,
  }));

  const linksIn = [];
  for (const s of slugs) {
    const matching = slugDevices.filter((sd) => sd.slug === s.id);
    if (matching.length) {
      for (const sd of matching) {
        linksIn.push({ from: sd.device_kind, to: s.id, weight: sd.count, status: s.status });
      }
    } else {
      linksIn.push({ from: channels[0].id, to: s.id, weight: 0.35, status: s.status });
    }
  }

  const linksOut = slugs.map((s) => ({
    from: s.id,
    to: s.host,
    weight: Math.max(0.35, s.total),
    status: s.status,
  }));

  const droplets = [];
  const allEdges = [
    ...linksIn.map((e, i) => ({ edge: e, stage: 'in', idx: i })),
    ...linksOut.map((e, i) => ({ edge: e, stage: 'out', idx: i })),
  ];
  for (const item of allEdges) {
    const count = item.edge.weight >= 1 ? Math.min(5, 1 + Math.ceil(item.edge.weight / 2)) : 1;
    for (let k = 0; k < count; k++) {
      droplets.push({
        stage: item.stage,
        idx: item.idx,
        t: (k / count + 0.04 * (item.idx % 3)) % 1,
        speed: item.edge.weight >= 1 ? 0.24 + (k % 3) * 0.06 : 0.14,
      });
    }
  }

  sankeyState.channels = channels;
  sankeyState.slugs = slugs;
  sankeyState.hosts = hosts;
  sankeyState.linksIn = linksIn;
  sankeyState.linksOut = linksOut;
  sankeyState.droplets = droplets;
}

const canvasBoxes = new WeakMap();

function measureCanvas(canvas) {
  let box = canvasBoxes.get(canvas);
  if (!box) {
    const rect = canvas.getBoundingClientRect();
    box = { width: rect.width, height: rect.height };
    canvasBoxes.set(canvas, box);
  }
  if (!box.width || !box.height) {
    const rect = canvas.getBoundingClientRect();
    box.width = rect.width;
    box.height = rect.height;
  }
  return box;
}

const telemetryResizeObserver = typeof ResizeObserver === 'function'
  ? new ResizeObserver((entries) => {
      for (const entry of entries) {
        canvasBoxes.set(entry.target, {
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        });
      }
    })
  : null;
if (sankeyCanvas) telemetryResizeObserver?.observe(sankeyCanvas);
if (activityCanvas) telemetryResizeObserver?.observe(activityCanvas);

function drawSankeyStage(dt) {
  const ctx = sankeyCanvas?.getContext('2d');
  if (!ctx) return;

  const rect = measureCanvas(sankeyCanvas);
  if (!rect.width || !rect.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const tw = Math.round(rect.width * dpr);
  const th = Math.round(rect.height * dpr);
  if (sankeyCanvas.width !== tw || sankeyCanvas.height !== th) {
    sankeyCanvas.width = tw;
    sankeyCanvas.height = th;
  }

  const w = rect.width;
  const h = rect.height;
  const accent = '212, 134, 8';
  const accentLabelHex = '#7D4800';
  const muted = '43, 76, 89';
  const errRgb = '185, 28, 28';
  const cardHex = document.documentElement.dataset.theme === 'light' ? '#FFFCF5' : '#F8F4EA';
  const textHex = '#0B2733';

  if (!reducedMotion) sankeyState.simTime += dt;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  if (!sankeyState.slugs.length) {
    ctx.restore();
    return;
  }

  const twoCol = w < 440;
  const compact = w < 620;
  const nodeW = twoCol
    ? Math.max(96, Math.floor((w - 58) / 2.25))
    : compact
      ? Math.max(88, Math.floor((w - 76) / 3.4))
      : 152;
  const nodeH = 34;
  const leftX = 14;
  const midX = twoCol ? leftX : Math.round((w - nodeW) * 0.5);
  const rightX = Math.round(w - nodeW - 14);
  const topPad = 28;
  const availH = Math.max(80, h - topPad - 18);

  // Column labels
  ctx.font = '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = `rgba(${muted}, 0.88)`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  if (!twoCol) {
    ctx.fillText('DEVICE', leftX, 14);
  }
  ctx.fillText('SHORT LINK', midX, 14);
  ctx.fillText('WEBSITE', rightX, 14);

  function layoutCol(list, x) {
    const gap = availH / list.length;
    for (let i = 0; i < list.length; i++) {
      list[i].x = x;
      list[i].w = nodeW;
      list[i].h = Math.min(nodeH, Math.max(26, gap - 8));
      list[i].y = topPad + gap * (i + 0.5) - list[i].h * 0.5;
      list[i].cy = list[i].y + list[i].h * 0.5;
    }
  }

  if (!twoCol) {
    layoutCol(sankeyState.channels, leftX);
  }
  layoutCol(sankeyState.slugs, midX);
  layoutCol(sankeyState.hosts, rightX);

  const byKind = {
    channel: new Map(sankeyState.channels.map((n) => [n.id, n])),
    slug: new Map(sankeyState.slugs.map((n) => [n.id, n])),
    host: new Map(sankeyState.hosts.map((n) => [n.id, n])),
  };

  let hoveredNode = null;
  const visibleLists = twoCol
    ? [sankeyState.slugs, sankeyState.hosts]
    : [sankeyState.channels, sankeyState.slugs, sankeyState.hosts];
  for (const list of visibleLists) {
    for (const n of list) {
      if (
        sankeyState.pointer.x >= n.x &&
        sankeyState.pointer.x <= n.x + n.w &&
        sankeyState.pointer.y >= n.y &&
        sankeyState.pointer.y <= n.y + n.h
      ) {
        hoveredNode = n;
      }
    }
  }

  function isEdgeHighlighted(edge, stage) {
    if (!hoveredNode) return true;
    if (hoveredNode.kind === 'channel') return stage === 'in' && edge.from === hoveredNode.id;
    if (hoveredNode.kind === 'slug') return (stage === 'in' && edge.to === hoveredNode.id) || (stage === 'out' && edge.from === hoveredNode.id);
    if (hoveredNode.kind === 'host') return stage === 'out' && edge.to === hoveredNode.id;
    return false;
  }

  function drawFlowBand(edge, fromNode, toNode, stage) {
    if (!fromNode || !toNode) return null;
    const p0 = { x: fromNode.x + fromNode.w, y: fromNode.cy };
    const p3 = { x: toNode.x, y: toNode.cy };
    const dx = Math.max(24, (p3.x - p0.x) * 0.52);
    const p1 = { x: p0.x + dx, y: p0.y };
    const p2 = { x: p3.x - dx, y: p3.y };

    const active = isEdgeHighlighted(edge, stage);
    const hasFilter = Boolean(hoveredNode);
    const colRgb = edge.status === 'expired' ? errRgb : accent;
    const strokeW = edge.weight >= 1 ? Math.min(18, 3 + edge.weight * 2.5) : 2.2;

    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);

    const grad = ctx.createLinearGradient(p0.x, 0, p3.x, 0);
    const alpha = !hasFilter ? 0.22 : active ? 0.55 : 0.06;
    grad.addColorStop(0, `rgba(${muted}, ${alpha * 0.7})`);
    grad.addColorStop(0.5, `rgba(${colRgb}, ${alpha})`);
    grad.addColorStop(1, `rgba(${colRgb}, ${alpha})`);

    ctx.strokeStyle = grad;
    ctx.lineWidth = strokeW;
    ctx.lineCap = 'round';
    ctx.stroke();

    return { p0, p1, p2, p3, colRgb, active };
  }

  const curvesIn = twoCol
    ? []
    : sankeyState.linksIn.map((e) =>
        drawFlowBand(e, byKind.channel.get(e.from), byKind.slug.get(e.to), 'in')
      );
  const curvesOut = sankeyState.linksOut.map((e) =>
    drawFlowBand(e, byKind.slug.get(e.from), byKind.host.get(e.to), 'out')
  );

  // Kinetic flowing droplets travelling cleanly across active Sankey bands
  for (const drop of sankeyState.droplets) {
    if (!reducedMotion) {
      drop.t = (drop.t + dt * drop.speed) % 1;
    }
    if (twoCol && drop.stage === 'in') continue;
    const curve = drop.stage === 'in' ? curvesIn[drop.idx] : curvesOut[drop.idx];
    if (!curve) continue;
    const pos = evalCubic(curve.p0, curve.p1, curve.p2, curve.p3, drop.t);
    const alpha = (curve.active ? 0.85 : 0.16) * Math.sin(drop.t * Math.PI);
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 2.7, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${curve.colRgb}, ${alpha})`;
    ctx.fill();
  }

  // Draw crisp Sankey pill nodes on top
  for (const list of visibleLists) {
    for (const n of list) {
      const isHot = hoveredNode === n;
      const isExpired = n.status === 'expired';
      const colRgb = isExpired ? errRgb : accent;

      roundedRectPath(ctx, n.x, n.y, n.w, n.h, 9);
      ctx.fillStyle = cardHex;
      ctx.fill();
      ctx.lineWidth = isHot ? 2 : 1.25;
      ctx.strokeStyle = n.kind === 'slug' || isHot ? `rgb(${colRgb})` : `rgba(${muted}, 0.45)`;
      ctx.stroke();

      ctx.font = n.kind === 'slug'
        ? '700 11px ui-monospace, SFMono-Regular, Menlo, monospace'
        : '550 11px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillStyle = textHex;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const maxLabelChars = compact ? 10 : 15;
      const txt = n.label.length > maxLabelChars ? `${n.label.slice(0, maxLabelChars - 2)}..` : n.label;
      ctx.fillText(txt, n.x + 9, n.cy);

      const countTxt = String(n.total);
      ctx.font = '700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = isExpired ? `rgb(${errRgb})` : accentLabelHex;
      ctx.textAlign = 'right';
      ctx.fillText(countTxt, n.x + n.w - 9, n.cy);
    }
  }

  const nextKey = hoveredNode ? `${hoveredNode.kind}:${hoveredNode.id}` : null;
  if (nextKey !== sankeyState.hoverItem) {
    sankeyState.hoverItem = nextKey;
    if (hoveredNode) {
      topologyInspector.textContent = `${hoveredNode.label} · ${hoveredNode.total} ${hoveredNode.total === 1 ? 'click' : 'clicks'}`;
    } else {
      topologyInspector.textContent = 'Move your mouse over any item below to trace how visitors reach your links';
    }
  }

  ctx.restore();
}

// ---- Visualization 2: Kinetic Fluid Bar Equalizer + Cumulative Flow Area ----
const deckState = {
  buckets: Array.from({ length: 24 }, () => ({ ts: Date.now(), creates: 0, redirects: 0, expired: 0 })),
  currR: new Float32Array(24),
  currC: new Float32Array(24),
  currCum: new Float32Array(24),
  hoverIdx: -1,
  simTime: 0,
};

function syncDeckBuckets(timeline) {
  if (!Array.isArray(timeline) || !timeline.length) return;
  deckState.buckets = timeline;
}

function drawActivityDeck(dt) {
  const ctx = activityCanvas?.getContext('2d');
  if (!ctx) return;

  const rect = measureCanvas(activityCanvas);
  if (!rect.width || !rect.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const tw = Math.round(rect.width * dpr);
  const th = Math.round(rect.height * dpr);
  if (activityCanvas.width !== tw || activityCanvas.height !== th) {
    activityCanvas.width = tw;
    activityCanvas.height = th;
  }

  const w = rect.width;
  const h = rect.height;
  const padX = 20;
  const padTop = 26;
  const padBottom = 30;
  const plotW = Math.max(60, w - padX * 2);
  const plotH = Math.max(50, h - padTop - padBottom);
  const accent = '212, 134, 8';
  const muted = '43, 76, 89';
  const textHex = '#0B2733';

  if (!reducedMotion) deckState.simTime += dt;

  const n = deckState.buckets.length;
  const ease = reducedMotion ? 1 : Math.min(1, dt * 8.0);

  let maxBar = 1;
  let maxCum = 1;
  let runningTotal = 0;
  const targetCum = [];
  for (let i = 0; i < n; i++) {
    const b = deckState.buckets[i];
    runningTotal += b.redirects + b.creates;
    targetCum.push(runningTotal);
    deckState.currR[i] += (b.redirects - deckState.currR[i]) * ease;
    deckState.currC[i] += (b.creates - deckState.currC[i]) * ease;
    deckState.currCum[i] += (runningTotal - deckState.currCum[i]) * ease;
    maxBar = Math.max(maxBar, b.redirects + b.creates, deckState.currR[i] + deckState.currC[i]);
    maxCum = Math.max(maxCum, runningTotal, deckState.currCum[i]);
  }

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // Clean horizontal studio grid
  for (const frac of [0, 0.33, 0.66, 1]) {
    const y = padTop + plotH * (1 - frac);
    ctx.beginPath();
    ctx.moveTo(padX, y);
    ctx.lineTo(w - padX, y);
    ctx.strokeStyle = `rgba(${muted}, 0.14)`;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // 1. Background cumulative spline area wave
  const colStep = plotW / n;
  const cumPts = [];
  for (let i = 0; i < n; i++) {
    const cx = padX + colStep * (i + 0.5);
    const cy = padTop + plotH - (deckState.currCum[i] / maxCum) * (plotH * 0.88);
    cumPts.push({ x: cx, y: cy });
  }

  ctx.beginPath();
  ctx.moveTo(cumPts[0].x, cumPts[0].y);
  for (let i = 0; i < cumPts.length - 1; i++) {
    const mx = (cumPts[i].x + cumPts[i + 1].x) * 0.5;
    const my = (cumPts[i].y + cumPts[i + 1].y) * 0.5;
    ctx.quadraticCurveTo(cumPts[i].x, cumPts[i].y, mx, my);
  }
  ctx.lineTo(cumPts[cumPts.length - 1].x, cumPts[cumPts.length - 1].y);

  ctx.save();
  ctx.lineTo(cumPts[cumPts.length - 1].x, padTop + plotH);
  ctx.lineTo(cumPts[0].x, padTop + plotH);
  ctx.closePath();
  const areaGrad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
  areaGrad.addColorStop(0, `rgba(${accent}, 0.18)`);
  areaGrad.addColorStop(1, `rgba(${accent}, 0.01)`);
  ctx.fillStyle = areaGrad;
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.moveTo(cumPts[0].x, cumPts[0].y);
  for (let i = 0; i < cumPts.length - 1; i++) {
    const mx = (cumPts[i].x + cumPts[i + 1].x) * 0.5;
    const my = (cumPts[i].y + cumPts[i + 1].y) * 0.5;
    ctx.quadraticCurveTo(cumPts[i].x, cumPts[i].y, mx, my);
  }
  ctx.lineTo(cumPts[cumPts.length - 1].x, cumPts[cumPts.length - 1].y);
  ctx.strokeStyle = `rgba(${accent}, 0.45)`;
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.setLineDash([]);

  // 2. Kinetic Fluid Equalizer Bars per bucket
  const barSlotW = Math.min(20, Math.max(6, colStep * 0.54));
  for (let i = 0; i < n; i++) {
    const cx = padX + colStep * (i + 0.5);
    const bx = cx - barSlotW * 0.5;
    const isHot = deckState.hoverIdx === i;

    const createH = (deckState.currC[i] / maxBar) * (plotH * 0.85);
    const redH = (deckState.currR[i] / maxBar) * (plotH * 0.85);
    const idleCap = 5 + Math.sin(deckState.simTime * 2.2 + i * 0.35) * 1.6;

    // Subtle track capsule behind every bucket so idle periods read as balanced studio columns
    roundedRectPath(ctx, bx, padTop + plotH - 6, barSlotW, 6, 3);
    ctx.fillStyle = isHot ? `rgba(${accent}, 0.35)` : `rgba(${muted}, 0.14)`;
    ctx.fill();

    // Created bar (warm neutral)
    if (createH > 1) {
      const ch = Math.max(6, createH);
      roundedRectPath(ctx, bx, padTop + plotH - ch, barSlotW, ch, 4);
      ctx.fillStyle = `rgba(${muted}, ${isHot ? 0.85 : 0.45})`;
      ctx.fill();
    }

    // Redirects bar (vivid emerald rising cleanly alongside/over)
    if (redH > 0.5) {
      const rh = Math.max(8, redH);
      const ry = padTop + plotH - rh;
      const barGrad = ctx.createLinearGradient(0, ry, 0, padTop + plotH);
      barGrad.addColorStop(0, `rgb(${accent})`);
      barGrad.addColorStop(1, `rgba(${accent}, 0.35)`);
      roundedRectPath(ctx, bx, ry, barSlotW, rh, 4);
      ctx.fillStyle = barGrad;
      ctx.fill();

      // Floating kinetic crest dot above active columns
      ctx.beginPath();
      ctx.arc(cx, Math.max(padTop + 4, ry - idleCap), isHot ? 3.8 : 2.6, 0, Math.PI * 2);
      ctx.fillStyle = `rgb(${accent})`;
      ctx.fill();
    }
  }

  // 3. Real timestamp ticks along bottom edge
  ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = `rgba(${muted}, 0.9)`;
  ctx.textBaseline = 'top';
  const yTick = padTop + plotH + 8;
  ctx.textAlign = 'left';
  ctx.fillText(formatBucketTime(deckState.buckets[0].ts, activeWindow), padX, yTick);
  ctx.textAlign = 'center';
  ctx.fillText(formatBucketTime(deckState.buckets[Math.floor(n / 2)].ts, activeWindow), w * 0.5, yTick);
  ctx.textAlign = 'right';
  ctx.fillText('Now', w - padX, yTick);

  // Hover readout highlight
  if (deckState.hoverIdx >= 0 && deckState.hoverIdx < n) {
    const i = deckState.hoverIdx;
    const b = deckState.buckets[i];
    const cx = padX + colStep * (i + 0.5);

    ctx.beginPath();
    ctx.moveTo(cx, padTop);
    ctx.lineTo(cx, padTop + plotH);
    ctx.strokeStyle = `rgba(${accent}, 0.5)`;
    ctx.setLineDash([3, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.arc(cumPts[i].x, cumPts[i].y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = textHex;
    ctx.fill();

    velocityReadout.textContent = `${formatBucketTime(b.ts, activeWindow)}: ${b.redirects} ${b.redirects === 1 ? 'click' : 'clicks'}, ${b.creates} ${b.creates === 1 ? 'new link' : 'new links'} (Running total: ${targetCum[i]})`;
  } else {
    velocityReadout.textContent = 'Move over the bars to see when your links were created and clicked';
  }

  ctx.restore();
}

// ---- Auxiliary Panels ----
function renderBarGroup(container, items, labelKey, emptyCopy) {
  container.replaceChildren();
  if (!items.length) {
    const empty = document.createElement('p');
    empty.className = 'panel-empty';
    empty.textContent = emptyCopy;
    container.appendChild(empty);
    return;
  }
  const total = Math.max(1, items.reduce((acc, item) => acc + item.count, 0));
  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'bar-row';

    const meta = document.createElement('div');
    meta.className = 'bar-row-meta';
    const nameEl = document.createElement('span');
    nameEl.textContent = item[labelKey];
    const valEl = document.createElement('span');
    valEl.className = 'bar-row-val';
    valEl.textContent = String(item.count);
    meta.append(nameEl, valEl);

    const track = document.createElement('div');
    track.className = 'bar-track';
    const fill = document.createElement('div');
    fill.className = 'bar-fill';
    const pct = Math.max(6, Math.round((item.count / total) * 100));
    track.appendChild(fill);
    fill.style.width = `${pct}%`;
    if (!reducedMotion && typeof fill.animate === 'function') {
      fill.animate(
        [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
        { duration: 580, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    }

    row.append(meta, track);
    container.appendChild(row);
  }
}

function renderEventFeed(events) {
  eventFeed.replaceChildren();
  if (!events.length) {
    const empty = document.createElement('p');
    empty.className = 'panel-empty';
    empty.textContent = 'No clicks or activity yet.';
    eventFeed.appendChild(empty);
    return;
  }

  for (const ev of events.slice(0, 10)) {
    const item = document.createElement('div');
    item.className = 'event-item';

    const badge = document.createElement('span');
    badge.className = `event-type-badge type-${ev.event_type}`;
    badge.textContent = ev.event_type === 'redirect' ? 'Clicked' : ev.event_type === 'expired' ? 'Expired' : 'Created';

    const slugEl = document.createElement('span');
    slugEl.className = 'event-slug';
    slugEl.textContent = `/${ev.slug}`;

    const metaEl = document.createElement('span');
    metaEl.className = 'event-meta';
    metaEl.textContent = `${formatDeviceLabel(ev.device_kind)} · ${formatRelativeTime(ev.occurred_at)}`;

    item.append(badge, slugEl, metaEl);
    eventFeed.appendChild(item);
  }
}

function renderTelemetryLinks(links) {
  linksList.replaceChildren();
  if (!links.length) {
    const empty = document.createElement('p');
    empty.className = 'panel-empty';
    empty.textContent = 'Create a short link first to see its stats here.';
    linksList.appendChild(empty);
    return;
  }

  for (const item of links) {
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
    link.addEventListener('click', () => {
      setTimeout(() => loadTelemetry(true), 800);
    });

    const target = document.createElement('p');
    target.className = 'recent-target';
    target.textContent = item.target_url;
    target.title = item.target_url;

    const meta = document.createElement('p');
    meta.className = 'recent-expiry';
    meta.textContent = `${item.status === 'expired' ? 'Expired' : 'Working'} · Last clicked: ${formatRelativeTime(item.last_clicked_at)}`;

    info.append(link, target, meta);

    const actions = document.createElement('div');
    actions.className = 'recent-actions';
    const hitBadge = document.createElement('span');
    hitBadge.className = 'hit-pill';
    hitBadge.textContent = `${item.redirects} ${item.redirects === 1 ? 'click' : 'clicks'}`;
    actions.appendChild(hitBadge);

    row.append(info, actions);
    linksList.appendChild(row);
  }
}

async function loadTelemetry(silent = false) {
  errorBanner.hidden = true;
  if (!silent) refreshBtn.classList.add('is-spinning');

  try {
    const params = new URLSearchParams({ window: activeWindow });
    const res = await fetch(`/api/telemetry?${params.toString()}`);
    const data = await res.json().catch(() => null);

    if (res.status === 401 && data) {
      lastSnapshot = null;
      lastDataSignature = '';
      renderAccountState({
        authenticated: false,
        oauthConfigured: Boolean(data.oauthConfigured),
        user: null,
      });
      fluid.setEnergy(0.08);
      return;
    }

    if (!res.ok || !data) throw new Error('Telemetry request failed');
    lastSnapshot = data;

    renderAccountState({
      authenticated: data.authenticated,
      oauthConfigured: data.oauthConfigured,
      user: data.user,
    });

    const nextSig = computeSnapshotSignature(data, activeWindow);
    const unchanged = silent && nextSig === lastDataSignature;
    lastDataSignature = nextSig;

    if (!unchanged) {
      animateCounter(kpiTotalLinks, data.summary.totalLinks);
      animateCounter(kpiActiveLinks, data.summary.activeLinks);
      animateCounter(kpiTotalRedirects, data.summary.totalRedirects);
      animateCounter(kpiWindowEvents, data.summary.eventsInWindow);

      syncSankeyData(data);
      syncDeckBuckets(data.timeline);
      const displayDevices = (data.devices || []).map((item) => ({
        ...item,
        label: formatDeviceLabel(item.label),
      }));
      const displayReferrers = (data.referrers || []).map((item) => ({
        ...item,
        host: item.host === 'Direct / QR' ? 'Typed directly or QR' : item.host,
      }));
      renderBarGroup(deviceBars, displayDevices, 'label', 'Open a short link once to see what device was used.');
      renderBarGroup(referrerBars, displayReferrers, 'host', 'No referring websites recorded yet.');
      renderEventFeed(data.recentEvents);
      renderTelemetryLinks(data.links);
      fluid.setEnergy(Math.min(0.85, 0.2 + data.summary.totalRedirects * 0.04));
    }
    startCanvasLoop();
  } catch {
    errorBanner.hidden = false;
  } finally {
    refreshBtn.classList.remove('is-spinning');
  }
}

// ---- Animation Loop ----
let animRaf = 0;
let lastFrame = performance.now();

function stepCanvases(now) {
  if (!lastAuthState.authenticated) {
    animRaf = 0;
    return;
  }
  const dt = Math.min((now - lastFrame) / 1000, 0.05);
  lastFrame = now;
  drawSankeyStage(dt);
  drawActivityDeck(dt);
  if (!reducedMotion && !document.hidden) {
    animRaf = requestAnimationFrame(stepCanvases);
  } else {
    animRaf = 0;
  }
}

function startCanvasLoop() {
  if (!animRaf && !document.hidden && lastAuthState.authenticated) {
    lastFrame = performance.now();
    animRaf = requestAnimationFrame(stepCanvases);
  }
}

async function submitGmailLogin(inputEl, errorEl, errorTextEl, closeModal = false) {
  errorEl.hidden = true;
  const email = inputEl.value.trim();
  try {
    const res = await fetch('/auth/local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      errorTextEl.textContent = payload.error || 'Could not connect Gmail.';
      errorEl.hidden = false;
      inputEl.focus();
      return;
    }
    if (closeModal && accountDialog.open) accountDialog.close();
    await loadTelemetry(false);
  } catch {
    errorTextEl.textContent = 'Connection error. Try again.';
    errorEl.hidden = false;
  }
}

// ---- Events ----
fluid.setTheme(window.__shortenTheme?.get() || 'dark');
window.__shortenTheme?.subscribe((nextTheme) => {
  fluid.setTheme(nextTheme);
  if (lastAuthState.authenticated) {
    drawSankeyStage(0.016);
    drawActivityDeck(0.016);
  }
});
refreshBtn.addEventListener('click', () => loadTelemetry(false));

for (const btn of windowBtns) {
  btn.addEventListener('click', () => {
    const win = btn.dataset.window || '24h';
    if (win === activeWindow) return;
    activeWindow = win;
    for (const other of windowBtns) {
      const selected = other === btn;
      other.classList.toggle('is-selected', selected);
      other.setAttribute('aria-pressed', String(selected));
    }
    loadTelemetry(false);
  });
}

sankeyCanvas?.addEventListener('pointermove', (e) => {
  sankeyState.pointer.x = e.offsetX;
  sankeyState.pointer.y = e.offsetY;
  if (reducedMotion) drawSankeyStage(0.016);
});

sankeyCanvas?.addEventListener('pointerleave', () => {
  sankeyState.pointer.x = -1;
  sankeyState.pointer.y = -1;
  if (reducedMotion) drawSankeyStage(0.016);
});

activityCanvas?.addEventListener('pointermove', (e) => {
  const width = activityCanvas.clientWidth || 300;
  const rel = (e.offsetX - 20) / Math.max(60, width - 40);
  deckState.hoverIdx = Math.max(0, Math.min(23, Math.floor(rel * 24)));
  if (reducedMotion) drawActivityDeck(0.016);
});

activityCanvas?.addEventListener('pointerleave', () => {
  deckState.hoverIdx = -1;
  if (reducedMotion) drawActivityDeck(0.016);
});

accountBtn.addEventListener('click', () => {
  accountBtn.setAttribute('aria-expanded', 'true');
  gmailError.hidden = true;
  accountDialog.showModal();
  if (!lastAuthState.authenticated && !lastAuthState.oauthConfigured) {
    gmailInput?.focus();
  }
});

closeAccountDialog.addEventListener('click', () => accountDialog.close());
accountDialog.addEventListener('close', () => {
  accountBtn.setAttribute('aria-expanded', 'false');
  accountBtn.focus();
});

localGmailForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  submitGmailLogin(gmailInput, gmailError, gmailErrorText, true);
});

gateGmailForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  submitGmailLogin(gateGmailInput, gateGmailError, gateGmailErrorText, false);
});

logoutBtn?.addEventListener('click', async () => {
  await fetch('/auth/logout', { method: 'POST' }).catch(() => {});
  lastSnapshot = null;
  lastDataSignature = '';
  accountDialog.close();
  renderAccountState({
    authenticated: false,
    oauthConfigured: lastAuthState.oauthConfigured,
    user: null,
  });
  fluid.setEnergy(0.08);
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    startCanvasLoop();
    if (lastAuthState.authenticated) loadTelemetry(true);
  }
});

reducedMotionQuery?.addEventListener?.('change', (e) => {
  reducedMotion = Boolean(e.matches);
  if (!reducedMotion) startCanvasLoop();
});

loadTelemetry(false);
startCanvasLoop();
setInterval(() => {
  if (!document.hidden && lastSnapshot) loadTelemetry(true);
}, 5000);
