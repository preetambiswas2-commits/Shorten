const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

varying vec2 v_uv;

uniform vec2 u_res;
uniform float u_time;
uniform vec2 u_mouse;
uniform vec2 u_vel;
uniform float u_dark;
uniform float u_energy;
uniform vec2 u_pulse_pos;
uniform float u_pulse_age;
uniform float u_pulse_kind;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float value = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    value += amp * noise(p);
    p = rot * p * 2.02 + vec2(11.3, 7.1);
    amp *= 0.5;
  }
  return value;
}

float fluidField(vec2 p, float t, vec2 mPos, vec2 mVel, vec2 pOrigin, float pAge) {
  // Viscous cursor swirl and wake perturbation
  vec2 diff = p - mPos;
  float mDist = length(diff);
  float mInfluence = exp(-mDist * 2.1);
  vec2 swirl = vec2(-diff.y, diff.x);
  p += swirl * (mInfluence * 0.24) - mVel * (mInfluence * 0.72);

  // Expanding concentric fluid pressure ripple on submit / success / click
  if (pAge >= 0.0 && pAge < 2.2) {
    vec2 pDiff = p - pOrigin;
    float pDist = length(pDiff) + 0.0001;
    float waveFront = pAge * 1.15;
    float ring = exp(-pow((pDist - waveFront) * 5.2, 2.0)) * (1.0 - smoothstep(0.0, 2.2, pAge));
    p += (pDiff / pDist) * sin((pDist - waveFront) * 18.0) * ring * 0.11;
  }

  vec2 q = vec2(
    fbm(p + vec2(t * 0.13, -t * 0.09)),
    fbm(p + vec2(5.2, 1.3) + vec2(-t * 0.11, t * 0.14))
  );

  vec2 r = vec2(
    fbm(p + 2.85 * q + vec2(1.7, 9.2) + t * 0.16),
    fbm(p + 2.85 * q + vec2(8.3, 2.8) - t * 0.13)
  );

  return fbm(p + 2.4 * r);
}

void main() {
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 p = (v_uv - 0.5) * vec2(aspect, 1.0) * 2.15;
  vec2 mPos = (u_mouse - 0.5) * vec2(aspect, 1.0) * 2.15;
  vec2 mVel = u_vel * vec2(aspect, 1.0);
  vec2 pOrigin = (u_pulse_pos - 0.5) * vec2(aspect, 1.0) * 2.15;

  float t = u_time * (0.85 + 0.45 * u_energy);
  float f = fluidField(p, t, mPos, mVel, pOrigin, u_pulse_age);

  // Extract silk ridges & caustics using screen-space derivatives when supported (3x fewer ALU ops)
  vec2 grad;
  #ifdef HAS_DERIV
    float worldPerPx = 2.15 / max(u_res.y, 1.0);
    grad = vec2(dFdx(f), dFdy(f)) / worldPerPx;
  #else
    float eps = 0.018;
    float fx = fluidField(p + vec2(eps, 0.0), t, mPos, mVel, pOrigin, u_pulse_age);
    float fy = fluidField(p + vec2(0.0, eps), t, mPos, mVel, pOrigin, u_pulse_age);
    grad = vec2(fx - f, fy - f) / eps;
  #endif
  float slope = clamp(length(grad), 0.0, 2.5);

  // Smooth specular light direction gliding gently across fluid folds
  vec2 lightDir = normalize(vec2(cos(t * 0.25) * 0.6 + 0.4, sin(t * 0.19) * 0.4 + 0.7));
  float spec = pow(clamp(dot(normalize(grad + 0.0001), lightDir), 0.0, 1.0), 4.0) * smoothstep(0.18, 1.25, slope);

  // Silk contour ribbons (soft organic elevation bands, zero harsh striping)
  float band = 0.5 + 0.5 * sin(f * 13.5 - t * 0.45);
  float ribbon = smoothstep(0.55, 0.96, band) * smoothstep(0.12, 0.85, f);
  float caustic = smoothstep(0.45, 1.45, slope) * smoothstep(0.32, 0.75, f);

  // Concentric pulse crest highlight
  float pulseGlow = 0.0;
  if (u_pulse_age >= 0.0 && u_pulse_age < 2.2) {
    float pDist = length(p - pOrigin);
    float front = u_pulse_age * 1.15;
    pulseGlow = exp(-pow((pDist - front) * 6.5, 2.0)) * (1.0 - smoothstep(0.0, 2.2, u_pulse_age));
  }

  // Inverted Ivory 60% ground: pale petrol silk core ceiling #D2DCE0 keeps #2B4C59 >= 6.60:1 and #7D4800 >= 5.38:1
  vec3 lBase = vec3(0.973, 0.957, 0.918);      // #F8F4EA warm ivory
  vec3 lClay = vec3(0.918, 0.886, 0.812);      // #EAE2CF soft parchment
  vec3 lMaxCore = vec3(0.824, 0.863, 0.878);   // #D2DCE0 pale petrol silk
  vec3 lPetrol = vec3(0.075, 0.267, 0.337);    // #134456 outer margin petrol blue
  vec3 lGold = vec3(0.949, 0.682, 0.137);      // #F2AE23 saffron gold crest accent
  vec3 lPulseErr = vec3(0.945, 0.812, 0.812);  // muted coral clay

  float outerMargin = smoothstep(0.28, 0.48, abs(v_uv.x - 0.5)) * smoothstep(780.0, 1080.0, u_res.x);

  vec3 lightCore = mix(lBase, lClay, smoothstep(0.20, 0.72, f) * 0.88);
  lightCore = mix(lightCore, lMaxCore, clamp(ribbon * 0.78 + caustic * (0.45 + 0.15 * u_energy), 0.0, 1.0));
  lightCore += vec3(0.025, 0.03, 0.028) * spec * 0.45;
  lightCore = max(lightCore, lMaxCore);
  vec3 lightOuter = mix(lightCore, lPetrol, caustic * 0.42 + ribbon * 0.22);
  lightOuter = mix(lightOuter, lGold, spec * 0.18 * smoothstep(0.58, 0.95, f));
  vec3 lightColor = mix(lightCore, lightOuter, outerMargin);

  // Default 60% Petrol Blue background: max core ceiling #134456 keeps Ivory #F8F4EA >= 9.61:1 and Saffron #F2AE23 >= 5.46:1
  vec3 dBase = vec3(0.035, 0.141, 0.188);      // #092430 deep maritime petrol blue
  vec3 dSlate = vec3(0.051, 0.192, 0.243);     // #0D313E mid petrol fold
  vec3 dMaxCore = vec3(0.075, 0.267, 0.337);   // #134456 safe petrol crest ceiling
  vec3 dIvory = vec3(0.973, 0.957, 0.918);     // #F8F4EA warm ivory specular highlight
  vec3 dGold = vec3(0.949, 0.682, 0.137);      // #F2AE23 saffron gold ribbon accent
  vec3 dPulseErr = vec3(0.245, 0.118, 0.122);  // muted crimson petrol

  vec3 darkCore = mix(dBase, dSlate, smoothstep(0.18, 0.72, f) * 0.95);
  darkCore = mix(darkCore, dMaxCore, clamp(ribbon * 0.78 + caustic * (0.55 + 0.20 * u_energy) + spec * 0.35, 0.0, 1.0));
  darkCore = min(darkCore, dMaxCore);
  float mHalo = exp(-dot(p - mPos, p - mPos) * 4.0);
  vec3 darkOuter = mix(darkCore, dIvory, caustic * 0.14 + spec * 0.14 + mHalo * 0.06);
  darkOuter = mix(darkOuter, dGold, clamp(caustic * 0.24 * smoothstep(0.55, 0.96, f) + mHalo * 0.15, 0.0, 0.44));
  vec3 darkColor = mix(darkCore, darkOuter, outerMargin);

  vec3 pulseAccent = mix(
    mix(lMaxCore, dMaxCore, u_dark),
    mix(lPulseErr, dPulseErr, u_dark),
    step(0.5, u_pulse_kind)
  );
  vec3 outerPulseAccent = mix(
    mix(lGold, dGold, u_dark),
    mix(vec3(0.86, 0.15, 0.15), vec3(0.97, 0.44, 0.44), u_dark),
    step(0.5, u_pulse_kind)
  );

  vec3 col = mix(lightColor, darkColor, u_dark);
  col = mix(col, mix(pulseAccent, outerPulseAccent, outerMargin * 0.75), pulseGlow * mix(0.45, 0.55, u_dark));

  // Fine organic ceramic grain to eliminate 8-bit banding
  float grain = (hash21(gl_FragCoord.xy + fract(t) * 19.0) - 0.5) * 0.012;
  gl_FragColor = vec4(clamp(col + grain, 0.0, 1.0), 1.0);
}
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function initWebGl(canvas) {
  let gl = null;
  try {
    gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' });
  } catch {
    gl = null;
  }
  if (!gl) return null;

  const hasDeriv = Boolean(gl.getExtension('OES_standard_derivatives'));
  const fragSource = hasDeriv
    ? `#extension GL_OES_standard_derivatives : enable\n#define HAS_DERIV 1\n${FRAG_SRC}`
    : FRAG_SRC;

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSource);
  if (!vs || !fs) return null;

  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  const aPos = gl.getAttribLocation(program, 'a_pos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  return {
    gl,
    program,
    uniforms: {
      res: gl.getUniformLocation(program, 'u_res'),
      time: gl.getUniformLocation(program, 'u_time'),
      mouse: gl.getUniformLocation(program, 'u_mouse'),
      vel: gl.getUniformLocation(program, 'u_vel'),
      dark: gl.getUniformLocation(program, 'u_dark'),
      energy: gl.getUniformLocation(program, 'u_energy'),
      pulsePos: gl.getUniformLocation(program, 'u_pulse_pos'),
      pulseAge: gl.getUniformLocation(program, 'u_pulse_age'),
      pulseKind: gl.getUniformLocation(program, 'u_pulse_kind'),
    },
  };
}

/**
 * Create the interactive fluid background simulation.
 * Runs a domain-warped WebGL curl-liquid surface with automatic Canvas 2D streamline fallback,
 * pointer wake responsiveness, radial impulse ripples, and pause / reduced-motion compliance.
 */
export function createFluidField(canvas) {
  if (!canvas) {
    return {
      triggerPulse() {},
      setTheme() {},
      setEnergy() {},
      setPaused() {},
      isPaused: () => false,
      destroy() {},
    };
  }

  const reducedMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  let paused = Boolean(reducedMotionQuery && reducedMotionQuery.matches);
  let targetDark = document.documentElement.dataset.theme === 'light' ? 0 : 1;
  let currentDark = targetDark;
  let targetEnergy = 0;
  let currentEnergy = 0;

  let width = 1;
  let height = 1;
  let dpr = 1;

  // Normalized coordinates [0..1] for smooth pointer advection
  const mouse = { x: 0.5, y: 0.56, tx: 0.5, ty: 0.56, vx: 0, vy: 0 };
  const pulse = { x: 0.5, y: 0.5, age: 9.0, kind: 0 };

  let glCtx = initWebGl(canvas);
  let ctx2d = glCtx ? null : canvas.getContext('2d');

  // Seed smooth ribbons for 2D fallback (zero empty ground if WebGL is unavailable)
  const strands = Array.from({ length: 18 }, (_, i) => ({
    offset: (i / 18) * Math.PI * 2,
    yRatio: 0.1 + (i / 18) * 0.82,
    amp: 24 + (i % 4) * 14,
    speed: 0.35 + (i % 5) * 0.08,
    width: i % 3 === 0 ? 2.2 : 1.3,
    isAccent: i % 4 === 0,
  }));

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    width = Math.max(1, window.innerWidth);
    height = Math.max(1, window.innerHeight);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    if (glCtx) {
      glCtx.gl.viewport(0, 0, canvas.width, canvas.height);
    }
  }

  function render2d(simTime) {
    if (!ctx2d) return;
    ctx2d.save();
    ctx2d.scale(dpr, dpr);

    // Interpolated Petrol Blue / Ivory / Saffron Gold colors for Canvas 2D fallback
    const bgHex = targetDark > 0.5 ? '#092430' : '#F8F4EA';
    ctx2d.fillStyle = bgHex;
    ctx2d.fillRect(0, 0, width, height);

    const mx = mouse.x * width;
    const my = (1 - mouse.y) * height;

    for (const s of strands) {
      ctx2d.beginPath();
      const baseY = s.yRatio * height;
      const step = Math.max(24, Math.floor(width / 22));
      for (let x = -step; x <= width + step; x += step) {
        const wave =
          Math.sin(x * 0.0045 + simTime * s.speed + s.offset) * s.amp +
          Math.cos(x * 0.0022 - simTime * 0.28 + s.offset * 1.7) * (s.amp * 0.55);
        const dx = x - mx;
        const dy = baseY + wave - my;
        const dist = Math.hypot(dx, dy);
        const deflect = Math.exp(-dist / 190) * (mouse.vx * 180 + (dy >= 0 ? 18 : -18));
        const y = baseY + wave + deflect;
        if (x === -step) ctx2d.moveTo(x, y);
        else ctx2d.lineTo(x, y);
      }

      if (targetDark > 0.5) {
        ctx2d.strokeStyle = s.isAccent ? 'rgba(242, 174, 35, 0.22)' : 'rgba(248, 244, 234, 0.09)';
      } else {
        ctx2d.strokeStyle = s.isAccent ? 'rgba(242, 174, 35, 0.22)' : 'rgba(13, 47, 60, 0.14)';
      }
      ctx2d.lineWidth = s.width;
      ctx2d.stroke();
    }

    if (pulse.age < 1.8) {
      const r = pulse.age * Math.max(width, height) * 0.45;
      const alpha = (1 - pulse.age / 1.8) * 0.30;
      ctx2d.beginPath();
      ctx2d.arc(pulse.x * width, (1 - pulse.y) * height, r, 0, Math.PI * 2);
      ctx2d.strokeStyle =
        pulse.kind > 0.5
          ? `rgba(220, 38, 38, ${alpha})`
          : `rgba(242, 174, 35, ${alpha})`;
      ctx2d.lineWidth = 2;
      ctx2d.stroke();
    }

    ctx2d.restore();
  }

  function renderGl(simTime) {
    const { gl, program, uniforms } = glCtx;
    gl.useProgram(program);
    gl.uniform2f(uniforms.res, canvas.width, canvas.height);
    gl.uniform1f(uniforms.time, simTime);
    gl.uniform2f(uniforms.mouse, mouse.x, mouse.y);
    gl.uniform2f(uniforms.vel, mouse.vx, mouse.vy);
    gl.uniform1f(uniforms.dark, currentDark);
    gl.uniform1f(uniforms.energy, currentEnergy);
    gl.uniform2f(uniforms.pulsePos, pulse.x, pulse.y);
    gl.uniform1f(uniforms.pulseAge, pulse.age);
    gl.uniform1f(uniforms.pulseKind, pulse.kind);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  let rafId = 0;
  let lastTs = performance.now();
  let simTime = 3.6;

  function drawStatic() {
    currentDark = targetDark;
    if (glCtx) {
      renderGl(simTime);
    } else {
      render2d(simTime);
    }
  }

  function tick(now) {
    const dt = Math.min((now - lastTs) / 1000, 0.05);
    lastTs = now;

    // Smooth cursor velocity and spring damping
    const prevX = mouse.x;
    const prevY = mouse.y;
    mouse.x += (mouse.tx - mouse.x) * Math.min(1, dt * 8.5);
    mouse.y += (mouse.ty - mouse.y) * Math.min(1, dt * 8.5);
    const instantVx = (mouse.x - prevX) / Math.max(dt, 0.008);
    const instantVy = (mouse.y - prevY) / Math.max(dt, 0.008);
    mouse.vx = mouse.vx * 0.86 + Math.max(-0.55, Math.min(0.55, instantVx * 0.16)) * 0.14;
    mouse.vy = mouse.vy * 0.86 + Math.max(-0.55, Math.min(0.55, instantVy * 0.16)) * 0.14;
    if (Math.abs(mouse.vx) < 1e-4) mouse.vx = 0;
    if (Math.abs(mouse.vy) < 1e-4) mouse.vy = 0;

    currentDark += (targetDark - currentDark) * Math.min(1, dt * 5.0);
    currentEnergy += (targetEnergy - currentEnergy) * Math.min(1, dt * 4.0);
    targetEnergy = Math.max(0, targetEnergy - dt * 0.45);

    if (!paused) {
      simTime += dt;
      if (pulse.age < 2.4) pulse.age += dt;
    }

    if (glCtx) {
      renderGl(simTime);
    } else {
      render2d(simTime);
    }

    if (!paused && !document.hidden) {
      rafId = requestAnimationFrame(tick);
    } else {
      rafId = 0;
    }
  }

  function startLoop() {
    if (rafId || paused || document.hidden) return;
    lastTs = performance.now();
    rafId = requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  const SURFACE_SELECTOR = '.workbench, .telemetry-stage-card, .telemetry-panel, .kpi-card, .recent-item, .qr-box';
  let activeSurface = null;
  let pendingPointer = null;
  let surfaceRaf = 0;

  function clearActiveSurface() {
    if (activeSurface) {
      activeSurface.removeAttribute('data-hover');
      activeSurface = null;
    }
  }

  function flushSurfaceGlow() {
    surfaceRaf = 0;
    if (!pendingPointer || paused) return;
    const { target, x, y } = pendingPointer;
    pendingPointer = null;
    const nextSurface = target?.closest?.(SURFACE_SELECTOR) || null;
    if (activeSurface && activeSurface !== nextSurface) {
      activeSurface.removeAttribute('data-hover');
    }
    activeSurface = nextSurface;
    if (activeSurface) {
      const rect = activeSurface.getBoundingClientRect();
      activeSurface.style.setProperty('--mx', `${Math.round(x - rect.left)}px`);
      activeSurface.style.setProperty('--my', `${Math.round(y - rect.top)}px`);
      activeSurface.setAttribute('data-hover', '1');
    }
  }

  function onPointerMove(event) {
    mouse.tx = Math.max(0, Math.min(1, event.clientX / width));
    // GL v_uv has y = 0 at bottom
    mouse.ty = Math.max(0, Math.min(1, 1 - event.clientY / height));
    if (paused || event.pointerType === 'touch') return;
    pendingPointer = { target: event.target, x: event.clientX, y: event.clientY };
    if (!surfaceRaf) {
      surfaceRaf = requestAnimationFrame(flushSurfaceGlow);
    }
  }

  function onPointerDown(event) {
    if (paused || event.pointerType === 'touch') return;
    if (event.target?.closest?.('input, select, textarea, dialog')) return;
    pulse.x = Math.max(0, Math.min(1, event.clientX / width));
    pulse.y = Math.max(0, Math.min(1, 1 - event.clientY / height));
    pulse.age = 0;
    pulse.kind = 0;
    targetEnergy = Math.min(1, targetEnergy + 0.35);
  }

  function onVisibilityChange() {
    if (document.hidden) {
      stopLoop();
    } else if (!paused) {
      startLoop();
    }
  }

  function onContextLost(event) {
    event.preventDefault();
    glCtx = null;
    ctx2d = canvas.getContext('2d');
    drawStatic();
  }

  function onReducedMotionChange(event) {
    paused = Boolean(event.matches);
    if (paused) {
      stopLoop();
      drawStatic();
    } else {
      startLoop();
    }
  }

  function onResize() {
    resize();
    if (paused) drawStatic();
  }

  canvas.addEventListener('webglcontextlost', onContextLost);
  window.addEventListener('resize', onResize, { passive: true });
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerdown', onPointerDown, { passive: true });
  document.addEventListener('pointerleave', clearActiveSurface, { passive: true });
  document.addEventListener('visibilitychange', onVisibilityChange);
  reducedMotionQuery?.addEventListener?.('change', onReducedMotionChange);

  resize();
  drawStatic();
  if (!paused && !document.hidden) {
    startLoop();
  }

  return {
    triggerPulse(clientX = width * 0.5, clientY = height * 0.48, kind = 'accent') {
      pulse.x = Math.max(0, Math.min(1, clientX / width));
      pulse.y = Math.max(0, Math.min(1, 1 - clientY / height));
      pulse.age = 0;
      pulse.kind = kind === 'error' ? 1 : 0;
      targetEnergy = Math.min(1, targetEnergy + 0.75);
      if (paused) drawStatic();
    },
    setTheme(theme) {
      targetDark = theme === 'dark' ? 1 : 0;
      // Snap immediately so fluid background and text contrast always stay synchronized
      currentDark = targetDark;
      if (paused) {
        drawStatic();
      }
    },
    setEnergy(amount) {
      targetEnergy = Math.max(0, Math.min(1, amount));
    },
    setPaused(nextPaused) {
      paused = Boolean(nextPaused);
      if (paused) {
        stopLoop();
        drawStatic();
      } else {
        startLoop();
      }
      return paused;
    },
    isPaused() {
      return paused;
    },
    destroy() {
      stopLoop();
      if (surfaceRaf) cancelAnimationFrame(surfaceRaf);
      clearActiveSurface();
      canvas.removeEventListener('webglcontextlost', onContextLost);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('pointerleave', clearActiveSurface);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      reducedMotionQuery?.removeEventListener?.('change', onReducedMotionChange);
    },
  };
}
