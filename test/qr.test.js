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

test('renderQrSvg returns valid self-contained SVG with viewBox and single path', () => {
  const svg = renderQrSvg('https://sho.rt/launch', { margin: 2, label: 'QR code for short link' });
  assert.match(svg, /^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /viewBox="0 0 \d+ \d+"/);
  assert.match(svg, /aria-label="QR code for short link"/);
  assert.match(svg, /<path d="M/);
  assert.ok(svg.endsWith('</svg>'));
});

test('encodeQrMatrix rejects empty or over-capacity text cleanly', () => {
  assert.throws(() => encodeQrMatrix(''), /empty/i);
  assert.throws(() => encodeQrMatrix('x'.repeat(300)), /too long/i);
});
