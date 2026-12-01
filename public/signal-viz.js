/**
 * Create the Link-to-QR Morph visualizer for Shorten.
 * Visualizes sprawling multi-line long URL segments curving smoothly into an
 * interlocking chain-link lens and emerging as a compact /alias pill beside
 * a softly breathing live micro-QR code tile.
 */
export function createSignalVisualizer(canvas) {
  if (!canvas) {
    return {
      setState() {},
      setActivity() {},
      setTheme() {},
      burst() {},
      destroy() {},
    };
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      setState() {},
      setActivity() {},
      setTheme() {},
      burst() {},
      destroy() {},
    };
  }

  const reducedMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  let reducedMotion = Boolean(reducedMotionQuery && reducedMotionQuery.matches);
  let isDark = true;

  let width = 640;
  let height = 92;
  let dpr = 1;

  let activity = 0;
  let targetActivity = 0.22;
  let savingsTarget = 0;
  let savingsCurrent = 0;
  let longLabel = 'https://example.com/summer-event-invitation';
  let shortLabel = '/summer';
  let burstStrength = 0;
  let burstKind = 'accent';
  const pointer = { x: -1, y: -1, active: false };

  // 3 long wrapping URL path bars on the left that fold smoothly into the link core
  const longUrlLines = [
    { offset: -16, lenRatio: 0.92, phase: 0.0 },
    { offset: 0, lenRatio: 0.78, phase: 1.4 },
    { offset: 16, lenRatio: 0.56, phase: 2.7 },
  ];

  // 7x7 stylized micro-QR blueprint (1 = corner finder / fixed, 2 = animated data dot)
  const qrPattern = [
    1, 1, 1, 0, 2, 1, 1,
    1, 0, 1, 2, 0, 1, 0,
    1, 1, 1, 0, 2, 1, 1,
    0, 2, 0, 2, 1, 0, 2,
    2, 0, 2, 0, 2, 2, 0,
    1, 1, 1, 2, 0, 2, 1,
    1, 0, 1, 0, 2, 1, 2,
  ];

  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width;
    height = rect.height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }

  function pillPath(x, y, w, h, r) {
    const rad = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  let rafId = 0;
  let lastTs = performance.now();
  let simTime = 1.0;
  let inViewport = true;

  function drawFrame(dt) {
    activity += (targetActivity - activity) * Math.min(1, dt * 5.2);
    savingsCurrent += (savingsTarget - savingsCurrent) * Math.min(1, dt * 4.8);
    burstStrength = Math.max(0, burstStrength - dt * 1.2);

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const accent = '212, 134, 8';
    const accentText = 'rgb(125, 72, 0)';
    const muted = '43, 76, 89';
    const inkHex = '#0B2733';
    const surfaceHex = isDark ? '#F8F4EA' : '#FFFCF5';
    const burstRgb = burstKind === 'error' ? '185, 28, 28' : accent;

    const midY = height * 0.56;
    const compact = width < 420;
    const leftX = 16;
    const leftZoneEnd = compact ? width * 0.32 : width * 0.34;
    const lensX = width * 0.49;
    const qrSize = compact ? 38 : 44;
    const qrX = width - qrSize - 18;
    const qrY = midY - qrSize * 0.5;

    const pointerOffset = (px) => {
      if (!pointer.active) return 0;
      const dx = px - pointer.x;
      return Math.exp(-(dx * dx) / 4200) * (pointer.y < midY ? 6.5 : -6.5);
    };

    // 1. Left Side: Stylized wrapping long-URL lines gently breathing and feeding into fluid curves
    const maxLineW = Math.max(52, leftZoneEnd - leftX - 10);
    const barAnchorX = leftX + maxLineW;
    for (let i = 0; i < longUrlLines.length; i++) {
      const line = longUrlLines[i];
      const breathe = Math.sin(simTime * 1.9 + line.phase) * (2.2 + activity * 3.0);
      const y = midY + line.offset + pointerOffset(leftX + maxLineW * 0.5) * 0.45;
      const w = Math.max(24, maxLineW * line.lenRatio + breathe);
      const startLineX = barAnchorX - w;

      // Flowing curve bridge from each long URL bar end cleanly into the chain-link center
      ctx.beginPath();
      ctx.moveTo(barAnchorX + 4, y);
      const cp1x = barAnchorX + (lensX - barAnchorX) * 0.45;
      const cp2x = barAnchorX + (lensX - barAnchorX) * 0.65;
      const waveY = Math.sin(simTime * 2.5 + line.phase) * (2.5 + activity * 2.5) + pointerOffset((barAnchorX + lensX) * 0.5);
      ctx.bezierCurveTo(cp1x, y + waveY, cp2x, midY, lensX - 18, midY);
      const flowGrad = ctx.createLinearGradient(barAnchorX, y, lensX - 16, midY);
      flowGrad.addColorStop(0, `rgba(${muted}, ${0.22 + activity * 0.2})`);
      flowGrad.addColorStop(1, `rgba(${burstStrength > 0.15 ? burstRgb : accent}, ${0.42 + activity * 0.3})`);
      ctx.strokeStyle = flowGrad;
      ctx.lineWidth = i === 1 ? 1.8 : 1.25;
      ctx.stroke();

      // Long link skeleton bar with rolling highlight shimmer
      pillPath(startLineX, y - 3.5, w, 7, 3.5);
      ctx.fillStyle = `rgba(${muted}, ${0.14 + activity * 0.08})`;
      ctx.fill();

      const shimmerPos = ((simTime * (0.45 + activity * 0.55) + i * 0.28) % 1.4) - 0.2;
      if (shimmerPos > 0 && shimmerPos < 1) {
        const dotX = startLineX + shimmerPos * w;
        const glow = ctx.createRadialGradient(dotX, y, 0.5, dotX, y, 16);
        glow.addColorStop(0, `rgba(${accent}, ${0.38 + activity * 0.25})`);
        glow.addColorStop(1, `rgba(${accent}, 0)`);
        ctx.fillStyle = glow;
        pillPath(startLineX, y - 3.5, w, 7, 3.5);
        ctx.fill();
      }
    }

    // Floating faint domain preview above the left URL block
    const maxSrcChars = compact ? 14 : 26;
    const srcText = longLabel.length > maxSrcChars ? `${longLabel.slice(0, maxSrcChars - 2)}..` : longLabel;
    ctx.font = compact
      ? '500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace'
      : '500 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = `rgba(${muted}, 0.84)`;
    ctx.textAlign = compact ? 'left' : 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(srcText, compact ? leftX : barAnchorX, midY - 28);

    // Traveling glowing golden drop flowing down the curves toward center + right
    for (let d = 0; d < 3; d++) {
      const prog = (simTime * (0.36 + activity * 0.32) + d / 3) % 1;
      const dx = barAnchorX + prog * (lensX - 18 - barAnchorX);
      const t = prog;
      const srcLine = longUrlLines[d % longUrlLines.length];
      const mt = 1 - t;
      const dy = mt * mt * (midY + srcLine.offset) + 2 * mt * t * (midY + srcLine.offset * 0.3) + t * t * midY;
      const dg = ctx.createRadialGradient(dx, dy, 0.5, dx, dy, 8);
      dg.addColorStop(0, `rgba(${burstStrength > 0.15 ? burstRgb : accent}, ${Math.sin(t * Math.PI) * 0.9})`);
      dg.addColorStop(1, `rgba(${accent}, 0)`);
      ctx.fillStyle = dg;
      ctx.beginPath();
      ctx.arc(dx, dy, 8, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Center: Breathing Interlocking Chain-Link Portal (brand motif!)
    const auraR = 28 + burstStrength * 18 + Math.sin(simTime * 2.2) * 2.5;
    const aura = ctx.createRadialGradient(lensX, midY, 3, lensX, midY, auraR);
    aura.addColorStop(0, `rgba(${burstStrength > 0.15 ? burstRgb : accent}, ${0.28 + burstStrength * 0.3})`);
    aura.addColorStop(1, `rgba(${accent}, 0)`);
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(lensX, midY, auraR, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(lensX, midY);
    const rot = Math.sin(simTime * 1.4) * 0.08 + (pointer.active ? ((pointer.y - midY) / 140) * 0.15 : 0);
    const scale = 1 + Math.sin(simTime * 2.8) * 0.04 + burstStrength * 0.16;
    ctx.rotate(rot);
    ctx.scale(scale, scale);

    // Outer smooth Ivory capsule behind chain glyph
    pillPath(-18, -14, 36, 28, 14);
    ctx.fillStyle = surfaceHex;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = `rgba(${burstStrength > 0.15 ? burstRgb : accent}, 0.72)`;
    ctx.stroke();

    // Two interlocking link loops inside the lens
    ctx.save();
    ctx.rotate(-0.45);
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = inkHex;
    pillPath(-10.5, -4.5, 13, 9, 4.5);
    ctx.stroke();
    ctx.strokeStyle = `rgb(${burstStrength > 0.15 ? burstRgb : accent})`;
    pillPath(-2.5, -4.5, 13, 9, 4.5);
    ctx.stroke();
    ctx.restore();
    ctx.restore();

    // 3. Right Bridge: Fluid curve from Chain Link -> Short Pill -> Live Micro-QR Tile
    const pillText = shortLabel.length > (compact ? 11 : 15) ? `${shortLabel.slice(0, compact ? 9 : 13)}..` : shortLabel;
    const pctText = savingsTarget > 0 ? `-${Math.round(savingsCurrent * 100)}%` : 'Ready';
    const showSavedBadge = !compact && savingsTarget > 0;
    const combinedText = showSavedBadge ? `${pillText} · ${pctText}` : pillText;

    ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    const shortPillW = Math.min(Math.max(66, ctx.measureText(combinedText).width + 20), Math.max(70, qrX - lensX - 36));
    const shortPillX = lensX + (qrX - lensX - shortPillW) * 0.45;
    const floatY = midY + Math.sin(simTime * 2.0) * 2.0 + pointerOffset(shortPillX + shortPillW * 0.5) * 0.35;

    // Curve from Chain Link into Short Pill
    ctx.beginPath();
    ctx.moveTo(lensX + 18, midY);
    ctx.bezierCurveTo(lensX + 28, midY, shortPillX - 10, floatY, shortPillX, floatY);
    ctx.strokeStyle = `rgba(${burstStrength > 0.15 ? burstRgb : accent}, 0.65)`;
    ctx.lineWidth = 2.1;
    ctx.stroke();

    // Curve from Short Pill into Live Micro-QR Tile
    ctx.beginPath();
    ctx.moveTo(shortPillX + shortPillW, floatY);
    ctx.bezierCurveTo(shortPillX + shortPillW + 14, floatY, qrX - 14, midY, qrX - 4, midY);
    ctx.strokeStyle = `rgba(${accent}, 0.45)`;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Condensed Short-Link Capsule
    pillPath(shortPillX, floatY - 12, shortPillW, 24, 12);
    ctx.fillStyle = surfaceHex;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = `rgba(${burstStrength > 0.15 ? burstRgb : accent}, 0.85)`;
    ctx.stroke();

    ctx.fillStyle = accentText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(combinedText, shortPillX + shortPillW * 0.5, floatY);

    // 4. Live Fluid Micro-QR Tile on far right
    pillPath(qrX - 4, qrY - 4, qrSize + 8, qrSize + 8, 9);
    ctx.fillStyle = surfaceHex;
    ctx.fill();
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = `rgba(${muted}, 0.28)`;
    ctx.stroke();

    const cellSize = qrSize / 7;
    const gap = 0.85;
    const scanSweep = ((simTime * 0.55) % 1.8) - 0.3;
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const val = qrPattern[r * 7 + c];
        if (!val) continue;
        const diag = (r + c) / 12;
        const wave = Math.sin(simTime * 2.8 - (r + c) * 0.55);
        const pulse = val === 2 ? 0.55 + 0.45 * wave : 1;
        const highlight = Math.max(0, 1 - Math.abs(diag - scanSweep) * 3.8);
        const cx = qrX + c * cellSize + cellSize * 0.5;
        const cy = qrY + r * cellSize + cellSize * 0.5;
        const box = (cellSize - gap) * (val === 1 ? 0.94 : 0.72 + pulse * 0.22);

        if (highlight > 0.2 || burstStrength > 0.2) {
          ctx.fillStyle = val === 1
            ? inkHex
            : `rgba(${accent}, ${Math.min(1, 0.5 + highlight * 0.5 + burstStrength * 0.4)})`;
        } else {
          ctx.fillStyle = val === 1 ? inkHex : `rgba(${muted}, ${0.38 + pulse * 0.38 + activity * 0.2})`;
        }

        pillPath(cx - box * 0.5, cy - box * 0.5, box, box, 1.4);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  function tick(now) {
    const dt = Math.min((now - lastTs) / 1000, 0.05);
    lastTs = now;
    if (!reducedMotion) simTime += dt;
    drawFrame(dt);
    if (!reducedMotion && !document.hidden && inViewport) rafId = requestAnimationFrame(tick);
    else rafId = 0;
  }

  function start() {
    if (rafId || reducedMotion || document.hidden || !inViewport) return;
    lastTs = performance.now();
    rafId = requestAnimationFrame(tick);
  }

  function stop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function onPointerMove(e) {
    pointer.x = e.offsetX;
    pointer.y = e.offsetY;
    pointer.active = true;
    if (reducedMotion) drawFrame(0.016);
  }

  function onPointerLeave() {
    pointer.active = false;
  }

  function onResize() {
    resize();
    drawFrame(0.016);
  }

  function onVisibility() {
    if (document.hidden) stop();
    else start();
  }

  function onReducedMotion(e) {
    reducedMotion = Boolean(e.matches);
    if (reducedMotion) {
      stop();
      drawFrame(0.016);
    } else {
      start();
    }
  }

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null;
  ro?.observe(canvas);
  const io = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((entries) => {
        const entry = entries[0];
        inViewport = entry ? entry.isIntersecting : true;
        if (inViewport) start();
        else stop();
      })
    : null;
  io?.observe(canvas);
  window.addEventListener('resize', onResize, { passive: true });
  canvas.addEventListener('pointermove', onPointerMove, { passive: true });
  canvas.addEventListener('pointerleave', onPointerLeave, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  reducedMotionQuery?.addEventListener?.('change', onReducedMotion);

  resize();
  drawFrame(0.016);
  start();

  return {
    setState({ inputLabel, outputLabel, ratio, active } = {}) {
      if (typeof inputLabel === 'string') longLabel = inputLabel;
      if (typeof outputLabel === 'string') shortLabel = outputLabel;
      if (typeof ratio === 'number') savingsTarget = Math.max(0, Math.min(0.96, ratio));
      if (typeof active === 'number') targetActivity = Math.max(0.16, Math.min(1, active));
      if (reducedMotion) drawFrame(0.016);
    },
    setActivity(val) {
      targetActivity = Math.max(0.16, Math.min(1, Number(val) || 0));
      if (reducedMotion) drawFrame(0.016);
    },
    setTheme(theme) {
      isDark = theme === 'dark';
      drawFrame(0.016);
    },
    burst(kind = 'accent') {
      burstKind = kind === 'error' ? 'error' : 'accent';
      burstStrength = 1;
      if (reducedMotion) drawFrame(0.016);
    },
    destroy() {
      stop();
      ro?.disconnect();
      io?.disconnect();
      window.removeEventListener('resize', onResize);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      reducedMotionQuery?.removeEventListener?.('change', onReducedMotion);
    },
  };
}
