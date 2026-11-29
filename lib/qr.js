const ALIGNMENT_POSITIONS = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

// [version]: { ecBits, totalData, ecPerBlock, g1Count, g1Data, g2Count, g2Data }
const VERSION_SPECS = [
  // Level M (ecBits: 0) preferred; Level L (ecBits: 1) used above 213 bytes up to 271 bytes.
  { version: 1, ecBits: 0, totalData: 16, ecPerBlock: 10, g1Count: 1, g1Data: 16, g2Count: 0, g2Data: 0 },
  { version: 2, ecBits: 0, totalData: 28, ecPerBlock: 16, g1Count: 1, g1Data: 28, g2Count: 0, g2Data: 0 },
  { version: 3, ecBits: 0, totalData: 44, ecPerBlock: 26, g1Count: 1, g1Data: 44, g2Count: 0, g2Data: 0 },
  { version: 4, ecBits: 0, totalData: 64, ecPerBlock: 18, g1Count: 2, g1Data: 32, g2Count: 0, g2Data: 0 },
  { version: 5, ecBits: 0, totalData: 86, ecPerBlock: 24, g1Count: 2, g1Data: 43, g2Count: 0, g2Data: 0 },
  { version: 6, ecBits: 0, totalData: 108, ecPerBlock: 16, g1Count: 4, g1Data: 27, g2Count: 0, g2Data: 0 },
  { version: 7, ecBits: 0, totalData: 124, ecPerBlock: 18, g1Count: 4, g1Data: 31, g2Count: 0, g2Data: 0 },
  { version: 8, ecBits: 0, totalData: 154, ecPerBlock: 22, g1Count: 2, g1Data: 38, g2Count: 2, g2Data: 39 },
  { version: 9, ecBits: 0, totalData: 182, ecPerBlock: 22, g1Count: 3, g1Data: 36, g2Count: 2, g2Data: 37 },
  { version: 10, ecBits: 0, totalData: 216, ecPerBlock: 26, g1Count: 4, g1Data: 43, g2Count: 1, g2Data: 44 },
  { version: 9, ecBits: 1, totalData: 232, ecPerBlock: 30, g1Count: 2, g1Data: 116, g2Count: 0, g2Data: 0 },
  { version: 10, ecBits: 1, totalData: 274, ecPerBlock: 18, g1Count: 2, g1Data: 68, g2Count: 2, g2Data: 69 },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
}

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function computeEcBytes(dataBytes, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(dataBytes.length + ecCount);
  res.set(dataBytes);
  for (let i = 0; i < dataBytes.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(dataBytes.length);
}

function selectSpec(byteLength) {
  for (const spec of VERSION_SPECS) {
    const countBits = spec.version >= 10 ? 16 : 8;
    const capacity = Math.floor((spec.totalData * 8 - 4 - countBits) / 8);
    if (byteLength <= capacity) {
      return spec;
    }
  }
  throw new Error('Text is too long to encode as a QR code (max 271 bytes).');
}

function encodeCodewords(bytes, spec) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, spec.version >= 10 ? 16 : 8);
  for (const b of bytes) {
    pushBits(b, 8);
  }

  const maxBits = spec.totalData * 8;
  const termBits = Math.min(4, maxBits - bits.length);
  pushBits(0, termBits);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.totalData);
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i + b];
    data[i / 8] = v;
  }

  const padBytes = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < spec.totalData; i++, p ^= 1) {
    data[i] = padBytes[p];
  }

  const blocks = [];
  const ecs = [];
  let offset = 0;
  for (let i = 0; i < spec.g1Count; i++) {
    const slice = data.slice(offset, offset + spec.g1Data);
    offset += spec.g1Data;
    blocks.push(slice);
    ecs.push(computeEcBytes(slice, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.g2Count; i++) {
    const slice = data.slice(offset, offset + spec.g2Data);
    offset += spec.g2Data;
    blocks.push(slice);
    ecs.push(computeEcBytes(slice, spec.ecPerBlock));
  }

  const out = [];
  const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of blocks) {
      if (i < blk.length) out.push(blk[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecs) {
      out.push(ec[i]);
    }
  }
  return Uint8Array.from(out);
}

function buildFunctionGrid(version) {
  const size = 17 + 4 * version;
  const modules = new Uint8Array(size * size);
  const fixed = new Uint8Array(size * size);

  const setFixed = (r, c, val) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r * size + c] = val ? 1 : 0;
      fixed[r * size + c] = 1;
    }
  };

  const placeFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const isDark =
          inOuter &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFixed(r, c, isDark);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    const bit = (i & 1) === 0 ? 1 : 0;
    setFixed(6, i, bit);
    setFixed(i, 6, bit);
  }

  const centers = ALIGNMENT_POSITIONS[version];
  for (const cr of centers) {
    for (const cc of centers) {
      if ((cr <= 8 && cc <= 8) || (cr <= 8 && cc >= size - 9) || (cr >= size - 9 && cc <= 8)) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const isDark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setFixed(cr + dr, cc + dc, isDark);
        }
      }
    }
  }

  // Reserve format info strips and dark module
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      fixed[8 * size + i] = 1;
      fixed[i * size + 8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    fixed[8 * size + (size - 1 - i)] = 1;
    fixed[(size - 1 - i) * size + 8] = 1;
  }
  setFixed(size - 8, 8, 1);

  if (version >= 7) {
    let rem = version << 12;
    for (let i = 17; i >= 12; i--) {
      if (rem & (1 << i)) rem ^= 0x1f25 << (i - 12);
    }
    const verBits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = (verBits >>> i) & 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFixed(a, b, bit);
      setFixed(b, a, bit);
    }
  }

  return { size, modules, fixed };
}

function placeDataBits(size, modules, fixed, codewords) {
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let up = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = up ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        const idx = r * size + c;
        if (fixed[idx]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        modules[idx] = bit;
      }
    }
    up = !up;
  }
}

function applyMaskAndFormat(size, baseModules, fixed, ecBits, maskId) {
  const modules = baseModules.slice();
  const maskFn = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ][maskId];

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const idx = r * size + c;
      if (!fixed[idx] && maskFn(r, c)) {
        modules[idx] ^= 1;
      }
    }
  }

  const data = (ecBits << 3) | maskId;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if (rem & (1 << i)) rem ^= 0x537 << (i - 10);
  }
  const format = ((data << 10) | rem) ^ 0x5412;

  for (let i = 0; i < 6; i++) {
    const bit = (format >>> i) & 1;
    modules[8 * size + (size - 1 - i)] = bit;
    modules[i * size + 8] = bit;
  }
  modules[8 * size + (size - 7)] = (format >>> 6) & 1;
  modules[7 * size + 8] = (format >>> 6) & 1;
  modules[8 * size + (size - 8)] = (format >>> 7) & 1;
  modules[8 * size + 8] = (format >>> 7) & 1;
  modules[8 * size + 7] = (format >>> 8) & 1;
  modules[(size - 7) * size + 8] = (format >>> 8) & 1;

  for (let i = 9; i < 15; i++) {
    const bit = (format >>> i) & 1;
    modules[8 * size + (14 - i)] = bit;
    modules[(size - 15 + i) * size + 8] = bit;
  }
  return modules;
}

function penaltyScore(size, modules) {
  let score = 0;
  for (let r = 0; r < size; r++) {
    let runColor = modules[r * size];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      const val = modules[r * size + c];
      if (val === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = val;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }

  for (let c = 0; c < size; c++) {
    let runColor = modules[c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      const val = modules[r * size + c];
      if (val === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = val;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }

  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const v = modules[r * size + c];
      darkCount += v;
      if (
        r + 1 < size &&
        c + 1 < size &&
        v === modules[r * size + c + 1] &&
        v === modules[(r + 1) * size + c] &&
        v === modules[(r + 1) * size + c + 1]
      ) {
        score += 3;
      }
    }
  }

  const checkFinderLike = (arr) => {
    let hits = 0;
    for (let i = 0; i <= arr.length - 11; i++) {
      const a =
        arr[i] === 1 &&
        arr[i + 1] === 0 &&
        arr[i + 2] === 1 &&
        arr[i + 3] === 1 &&
        arr[i + 4] === 1 &&
        arr[i + 5] === 0 &&
        arr[i + 6] === 1 &&
        arr[i + 7] === 0 &&
        arr[i + 8] === 0 &&
        arr[i + 9] === 0 &&
        arr[i + 10] === 0;
      const b =
        arr[i] === 0 &&
        arr[i + 1] === 0 &&
        arr[i + 2] === 0 &&
        arr[i + 3] === 0 &&
        arr[i + 4] === 1 &&
        arr[i + 5] === 0 &&
        arr[i + 6] === 1 &&
        arr[i + 7] === 1 &&
        arr[i + 8] === 1 &&
        arr[i + 9] === 0 &&
        arr[i + 10] === 1;
      if (a || b) hits++;
    }
    return hits * 40;
  };

  for (let r = 0; r < size; r++) {
    score += checkFinderLike(modules.subarray(r * size, (r + 1) * size));
  }
  const col = new Uint8Array(size);
  for (let c = 0; c < size; c++) {
    for (let r = 0; r < size; r++) col[r] = modules[r * size + c];
    score += checkFinderLike(col);
  }

  const pct = (darkCount * 100) / (size * size);
  const diff = Math.min(Math.abs(Math.floor(pct / 5) * 5 - 50), Math.abs(Math.ceil(pct / 5) * 5 - 50));
  score += Math.floor(diff / 5) * 10;
  return score;
}

/** Encode UTF-8 text into a scannable ISO/IEC 18004 QR matrix (versions 1 to 10). */
export function encodeQrMatrix(text) {
  if (typeof text !== 'string' || !text.length) {
    throw new Error('QR payload must not be empty.');
  }
  const bytes = new TextEncoder().encode(text);
  const spec = selectSpec(bytes.length);
  const codewords = encodeCodewords(bytes, spec);
  const { size, modules, fixed } = buildFunctionGrid(spec.version);
  placeDataBits(size, modules, fixed, codewords);

  let bestMask = null;
  let bestScore = Infinity;
  for (let maskId = 0; maskId < 8; maskId++) {
    const candidate = applyMaskAndFormat(size, modules, fixed, spec.ecBits, maskId);
    const score = penaltyScore(size, candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMask = candidate;
    }
  }

  return { size, version: spec.version, modules: bestMask };
}

function escapeAttr(str) {
  return String(str).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Render a UTF-8 string as a self-contained crisp SVG QR code. */
export function renderQrSvg(text, { margin = 2, label = 'QR code' } = {}) {
  const { size, modules } = encodeQrMatrix(text);
  const total = size + margin * 2;
  const commands = [];

  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (modules[r * size + c]) {
        const start = c;
        while (c < size && modules[r * size + c]) c++;
        commands.push(`M${start + margin},${r + margin}h${c - start}v1h-${c - start}z`);
      } else {
        c++;
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" role="img" aria-label="${escapeAttr(label)}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#FFFFFF"/><path d="${commands.join('')}" fill="#1C1917"/></svg>`;
}
