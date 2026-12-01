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

const TEXT_ENCODER = new TextEncoder();
const RS_POLY_CACHE = new Map();

function rsGeneratorPoly(degree) {
  const cached = RS_POLY_CACHE.get(degree);
  if (cached) return cached;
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
  const typed = Uint8Array.from(poly);
  RS_POLY_CACHE.set(degree, typed);
  return typed;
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
  const data = new Uint8Array(spec.totalData);
  let bitPos = 0;
  const maxBits = spec.totalData * 8;
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) {
      if ((val >>> i) & 1) {
        data[bitPos >>> 3] |= 1 << (7 - (bitPos & 7));
      }
      bitPos++;
    }
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, spec.version >= 10 ? 16 : 8);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  bitPos = Math.min(maxBits, bitPos + 4);
  const usedBytes = (bitPos + 7) >>> 3;
  const padBytes = [0xec, 0x11];
  for (let i = usedBytes, p = 0; i < spec.totalData; i++, p ^= 1) {
    data[i] = padBytes[p];
  }

  const blocks = [];
  const ecs = [];
  let offset = 0;
  for (let i = 0; i < spec.g1Count; i++) {
    const slice = data.subarray(offset, offset + spec.g1Data);
    offset += spec.g1Data;
    blocks.push(slice);
    ecs.push(computeEcBytes(slice, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.g2Count; i++) {
    const slice = data.subarray(offset, offset + spec.g2Data);
    offset += spec.g2Data;
    blocks.push(slice);
    ecs.push(computeEcBytes(slice, spec.ecPerBlock));
  }

  const out = new Uint8Array(spec.totalData + (spec.g1Count + spec.g2Count) * spec.ecPerBlock);
  let outIdx = 0;
  const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
  for (let i = 0; i < maxDataLen; i++) {
    for (let b = 0; b < blocks.length; b++) {
      if (i < blocks[b].length) out[outIdx++] = blocks[b][i];
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < ecs.length; b++) {
      out[outIdx++] = ecs[b][i];
    }
  }
  return out;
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

const MASK_FNS = [
  (r, c) => ((r + c) & 1) === 0,
  (r) => (r & 1) === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (((r >> 1) + Math.floor(c / 3)) & 1) === 0,
  (r, c) => ((r * c) & 1) + ((r * c) % 3) === 0,
  (r, c) => ((((r * c) & 1) + ((r * c) % 3)) & 1) === 0,
  (r, c) => ((((r + c) & 1) + ((r * c) % 3)) & 1) === 0,
];

function applyMaskAndFormat(size, baseModules, fixed, ecBits, maskId, outModules) {
  outModules.set(baseModules);
  const maskFn = MASK_FNS[maskId];

  for (let r = 0; r < size; r++) {
    const rowOff = r * size;
    for (let c = 0; c < size; c++) {
      const idx = rowOff + c;
      if (!fixed[idx] && maskFn(r, c)) {
        outModules[idx] ^= 1;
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
    outModules[8 * size + (size - 1 - i)] = bit;
    outModules[i * size + 8] = bit;
  }
  outModules[8 * size + (size - 7)] = (format >>> 6) & 1;
  outModules[7 * size + 8] = (format >>> 6) & 1;
  outModules[8 * size + (size - 8)] = (format >>> 7) & 1;
  outModules[8 * size + 8] = (format >>> 7) & 1;
  outModules[8 * size + 7] = (format >>> 8) & 1;
  outModules[(size - 7) * size + 8] = (format >>> 8) & 1;

  for (let i = 9; i < 15; i++) {
    const bit = (format >>> i) & 1;
    outModules[8 * size + (14 - i)] = bit;
    outModules[(size - 15 + i) * size + 8] = bit;
  }
  return outModules;
}

function finderLikePenalty(modules, start, stride, size) {
  let hits = 0;
  const s1 = stride;
  const s2 = stride * 2;
  const s3 = stride * 3;
  const s4 = stride * 4;
  const s5 = stride * 5;
  const s6 = stride * 6;
  const s7 = stride * 7;
  const s8 = stride * 8;
  const s9 = stride * 9;
  const s10 = stride * 10;
  const limit = size - 11;
  for (let i = 0, p = start; i <= limit; i++, p += stride) {
    const m0 = modules[p];
    if (
      m0 === 1 &&
      modules[p + s1] === 0 &&
      modules[p + s2] === 1 &&
      modules[p + s3] === 1 &&
      modules[p + s4] === 1 &&
      modules[p + s5] === 0 &&
      modules[p + s6] === 1 &&
      modules[p + s7] === 0 &&
      modules[p + s8] === 0 &&
      modules[p + s9] === 0 &&
      modules[p + s10] === 0
    ) {
      hits++;
    } else if (
      m0 === 0 &&
      modules[p + s1] === 0 &&
      modules[p + s2] === 0 &&
      modules[p + s3] === 0 &&
      modules[p + s4] === 1 &&
      modules[p + s5] === 0 &&
      modules[p + s6] === 1 &&
      modules[p + s7] === 1 &&
      modules[p + s8] === 1 &&
      modules[p + s9] === 0 &&
      modules[p + s10] === 1
    ) {
      hits++;
    }
  }
  return hits * 40;
}

function penaltyScore(size, modules) {
  let score = 0;
  for (let r = 0; r < size; r++) {
    const rowOff = r * size;
    let runColor = modules[rowOff];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      const val = modules[rowOff + c];
      if (val === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = val;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
    score += finderLikePenalty(modules, rowOff, 1, size);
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
    score += finderLikePenalty(modules, c, size, size);
  }

  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    const rowOff = r * size;
    const nextOff = rowOff + size;
    for (let c = 0; c < size; c++) {
      const v = modules[rowOff + c];
      darkCount += v;
      if (
        r + 1 < size &&
        c + 1 < size &&
        v === modules[rowOff + c + 1] &&
        v === modules[nextOff + c] &&
        v === modules[nextOff + c + 1]
      ) {
        score += 3;
      }
    }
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
  const bytes = TEXT_ENCODER.encode(text);
  const spec = selectSpec(bytes.length);
  const codewords = encodeCodewords(bytes, spec);
  const { size, modules, fixed } = buildFunctionGrid(spec.version);
  placeDataBits(size, modules, fixed, codewords);

  const cellCount = size * size;
  const candidate = new Uint8Array(cellCount);
  const bestMask = new Uint8Array(cellCount);
  let bestScore = Infinity;
  for (let maskId = 0; maskId < 8; maskId++) {
    applyMaskAndFormat(size, modules, fixed, spec.ecBits, maskId, candidate);
    const score = penaltyScore(size, candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMask.set(candidate);
    }
  }

  return { size, version: spec.version, modules: bestMask };
}

function escapeAttr(str) {
  return String(str).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Render a UTF-8 string as a self-contained crisp SVG QR code with ISO 4-module quiet zone. */
export function renderQrSvg(text, { margin = 4, label = 'QR code' } = {}) {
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

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" role="img" aria-label="${escapeAttr(label)}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path d="${commands.join('')}" fill="#092430"/></svg>`;
}
