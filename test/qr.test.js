import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeQrMatrix, renderQrSvg } from '../lib/qr.js';

test('encodeQrMatrix handles short and long URLs across versions 1-10 with valid finder patterns', () => {
  const shortQr = encodeQrMatrix('https://sho.rt/abc1234');
  assert.ok(shortQr.version >= 1 && shortQr.version <= 10);
  assert.equal(shortQr.size, 17 + 4 * shortQr.version);
  assert.equal(shortQr.modules.length, shortQr.size * shortQr.size);
  // Top-left finder pattern outer border top-left corner and inner 3x3 center must be dark (1)
  assert.equal(shortQr.modules[0], 1);
  assert.equal(shortQr.modules[3 * shortQr.size + 3], 1);
  assert.equal(shortQr.modules[7 * shortQr.size + 7], 0); // separator ring

  const longUrl = 'https://my-deployed-url-shortener.example.com/' + 'a'.repeat(110);
  const longQr = encodeQrMatrix(longUrl);
  assert.ok(longQr.version >= 4 && longQr.version <= 10);
  assert.equal(longQr.modules.length, longQr.size * longQr.size);
});

test('renderQrSvg returns valid self-contained SVG with ISO 4-module default quiet zone', () => {
  const qr = encodeQrMatrix('https://sho.rt/launch');
  const svgDefault = renderQrSvg('https://sho.rt/launch', { label: 'QR code for short link' });
  assert.match(svgDefault, /^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svgDefault, new RegExp(`viewBox="0 0 ${qr.size + 8} ${qr.size + 8}"`));
  assert.match(svgDefault, /aria-label="QR code for short link"/);
  assert.match(svgDefault, /<path d="M/);
  assert.ok(svgDefault.endsWith('</svg>'));
});

test('ISO/IEC 18004 full format, block deinterleaving, RS syndrome=0, and payload decode across versions 1-10', () => {
  const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  const SPECS = [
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
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
  const MASKS = [
    (r, c) => ((r + c) & 1) === 0,
    (r) => (r & 1) === 0,
    (_r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (((r >> 1) + Math.floor(c / 3)) & 1) === 0,
    (r, c) => ((r * c) & 1) + ((r * c) % 3) === 0,
    (r, c) => ((((r * c) & 1) + ((r * c) % 3)) & 1) === 0,
    (r, c) => ((((r + c) & 1) + ((r * c) % 3)) & 1) === 0,
  ];

  for (const text of [
    'Hello',
    'https://sho.rt/launch',
    'http://192.168.1.5:3000/summer',
    'https://example.com/' + 'a'.repeat(55),
    'https://example.com/' + 'b'.repeat(95),
    'https://example.com/' + 'c'.repeat(170),
    'https://example.com/🚀?q=東京',
    'x'.repeat(271),
  ]) {
    const qr = encodeQrMatrix(text);
    const n = qr.size;
    const m = qr.modules;
    const v = qr.version;
    let fmtA = 0;
    let fmtB = 0;
    for (const c of [0, 1, 2, 3, 4, 5, 7, 8]) fmtA = (fmtA << 1) | m[8 * n + c];
    for (const r of [7, 5, 4, 3, 2, 1, 0]) fmtA = (fmtA << 1) | m[r * n + 8];
    for (let r = n - 1; r >= n - 7; r--) fmtB = (fmtB << 1) | m[r * n + 8];
    for (let c = n - 8; c < n; c++) fmtB = (fmtB << 1) | m[8 * n + c];
    assert.equal(fmtA, fmtB);
    const decFmt = fmtA ^ 0x5412;
    const ecBits = decFmt >>> 13;
    const maskId = (decFmt >>> 10) & 7;
    const spec = SPECS.find((s) => s.version === v && s.ecBits === ecBits);
    assert.ok(spec);

    const res = new Uint8Array(n * n);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if ((r <= 8 && c <= 8) || (r <= 8 && c >= n - 8) || (r >= n - 8 && c <= 8) || r === 6 || c === 6) {
          res[r * n + c] = 1;
        }
        if (v >= 7 && ((r < 6 && c >= n - 11) || (c < 6 && r >= n - 11))) res[r * n + c] = 1;
      }
    }
    for (const cr of ALIGN[v]) {
      for (const cc of ALIGN[v]) {
        if ((cr <= 8 && cc <= 8) || (cr <= 8 && cc >= n - 9) || (cr >= n - 9 && cc <= 8)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) res[(cr + dr) * n + (cc + dc)] = 1;
        }
      }
    }

    const bits = [];
    let up = true;
    for (let right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let s = 0; s < n; s++) {
        const r = up ? n - 1 - s : s;
        for (let dx = 0; dx < 2; dx++) {
          const c = right - dx;
          if (res[r * n + c]) continue;
          let b = m[r * n + c];
          if (MASKS[maskId](r, c)) b ^= 1;
          bits.push(b);
        }
      }
      up = !up;
    }

    const totalCw = spec.totalData + (spec.g1Count + spec.g2Count) * spec.ecPerBlock;
    const raw = [];
    for (let i = 0; i < totalCw; i++) {
      let byte = 0;
      for (let k = 0; k < 8; k++) byte = (byte << 1) | bits[i * 8 + k];
      raw.push(byte);
    }
    const blockCount = spec.g1Count + spec.g2Count;
    const blocks = Array.from({ length: blockCount }, (_, idx) => new Array(idx < spec.g1Count ? spec.g1Data : spec.g2Data));
    const ecs = Array.from({ length: blockCount }, () => new Array(spec.ecPerBlock));
    let ptr = 0;
    const maxD = Math.max(spec.g1Data, spec.g2Data);
    for (let col = 0; col < maxD; col++) {
      for (let b = 0; b < blockCount; b++) if (col < blocks[b].length) blocks[b][col] = raw[ptr++];
    }
    for (let col = 0; col < spec.ecPerBlock; col++) {
      for (let b = 0; b < blockCount; b++) ecs[b][col] = raw[ptr++];
    }
    for (let b = 0; b < blockCount; b++) {
      const full = [...blocks[b], ...ecs[b]];
      for (let r = 0; r < spec.ecPerBlock; r++) {
        let y = 0;
        for (const c of full) y = mul(y, EXP[r]) ^ c;
        assert.equal(y, 0, `Non-zero RS syndrome v${v} block ${b}`);
      }
    }
    const dataBits = blocks.flat().map((byte) => byte.toString(2).padStart(8, '0')).join('');
    assert.equal(parseInt(dataBits.slice(0, 4), 2), 4);
    const countBits = v >= 10 ? 16 : 8;
    const len = parseInt(dataBits.slice(4, 4 + countBits), 2);
    const outBytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      outBytes[i] = parseInt(dataBits.slice(4 + countBits + i * 8, 4 + countBits + (i + 1) * 8), 2);
    }
    assert.equal(new TextDecoder().decode(outBytes), text);
  }
});

test('encodeQrMatrix rejects empty or over-capacity text cleanly', () => {
  assert.throws(() => encodeQrMatrix(''), /empty/i);
  assert.throws(() => encodeQrMatrix('x'.repeat(272)), /too long/i);
  assert.throws(() => encodeQrMatrix('🚀'.repeat(68)), /too long/i);
});

test('encodeQrMatrix handles exact byte boundaries, multibyte UTF-8, timing strips, and dark module', () => {
  assert.equal(encodeQrMatrix('a'.repeat(14)).version, 1);
  assert.equal(encodeQrMatrix('a'.repeat(15)).version, 2);
  assert.equal(encodeQrMatrix('a'.repeat(213)).version, 10);
  assert.equal(encodeQrMatrix('a'.repeat(214)).version, 9);

  const maxQr = encodeQrMatrix('a'.repeat(271));
  assert.equal(maxQr.version, 10);
  assert.equal(maxQr.size, 57);

  // Multibyte UTF-8 capacity counted in bytes (67 * 4 = 268 <= 271 bytes)
  const utf8Qr = encodeQrMatrix('🚀'.repeat(67));
  assert.equal(utf8Qr.version, 10);

  // Verify structural timing strips, alignment core, and dark module on version 7 (45x45)
  const v7 = encodeQrMatrix('https://example.com/' + 'z'.repeat(95));
  assert.equal(v7.version, 7);
  for (let i = 8; i < v7.size - 8; i++) {
    const expected = (i & 1) === 0 ? 1 : 0;
    assert.equal(v7.modules[6 * v7.size + i], expected);
    assert.equal(v7.modules[i * v7.size + 6], expected);
  }
  assert.equal(v7.modules[(v7.size - 8) * v7.size + 8], 1);

  // Determinism & SVG label escaping
  const escaped = renderQrSvg('https://sho.rt/xss', { label: 'QR "<a>&"' });
  assert.match(escaped, /aria-label="QR &quot;&lt;a&gt;&amp;&quot;"/);
  assert.deepEqual(encodeQrMatrix('https://sho.rt/xss'), encodeQrMatrix('https://sho.rt/xss'));
});
