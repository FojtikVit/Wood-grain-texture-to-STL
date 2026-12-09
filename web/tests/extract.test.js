import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanup, extractMask, EXTRACT_DEFAULTS } from '../src/core/extract.js';
import { gaussianBlur, mirrorIndex, quantiles, reflectIndex, resizeBilinear, rgbaToGray } from '../src/core/filters.js';
import { distanceTransform, label, removeThinComponents } from '../src/core/morphology.js';
import { otsuThreshold } from '../src/core/threshold.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth brightness gradient + sinusoidal grain + noise. */
function syntheticWood(w = 300, h = 200, seed = 1) {
  const rand = mulberry32(seed);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const grain = 0.5 + 0.2 * Math.sin(x / 6 + 2 * Math.sin(y / 40));
      out[y * w + x] = Math.min(1, Math.max(0, grain + (0.3 * x) / w + 0.04 * (rand() - 0.5)));
    }
  }
  return out;
}

const mean = (mask, w, x0, x1) => {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < mask.length; i++) {
    const x = i % w;
    if (x >= x0 && x < x1) {
      sum += mask[i];
      n++;
    }
  }
  return sum / n;
};

for (const method of ['otsu', 'local', 'sauvola', 'quantile']) {
  test(`${method} gives a balanced mask on unevenly lit wood`, () => {
    const r = extractMask(syntheticWood(), 300, 200, { method });
    assert.ok(r.fillFraction > 0.3 && r.fillFraction < 0.7, `fill ${r.fillFraction}`);
    // illumination flattening: similar dark share on the left and right halves
    assert.ok(Math.abs(mean(r.mask, 300, 0, 150) - mean(r.mask, 300, 150, 300)) < 0.15);
  });
}

test('degenerate thresholds fall back to a fixed dark share', () => {
  const img = new Float32Array(100 * 100).fill(0.5);
  for (let i = 0; i < img.length; i++) if (i % 100 >= 90) img[i] += 0.001;
  const r = extractMask(img, 100, 100, { method: 'otsu', flattenSigma: 0, clahe: false, minArea: 0, blur: 0 });
  assert.equal(r.method, 'quantile');
  assert.ok(r.log.some((line) => line.startsWith('WARNING')));
});

test('invert flips the mask exactly', () => {
  const img = syntheticWood();
  const a = extractMask(img, 300, 200, { minArea: 0 }).mask;
  const b = extractMask(img, 300, 200, { minArea: 0, invert: true }).mask;
  assert.ok(a.every((v, i) => v === 1 - b[i]));
});

test('a ready-made mask passes through unchanged', () => {
  const img = Float32Array.from({ length: 64 * 64 }, (_, i) => ((i % 64) % 32 < 16 ? 0.1 : 0.9));
  const r = extractMask(img, 64, 64, { method: 'mask', minArea: 0 });
  assert.ok(r.mask.every((v, i) => v === (img[i] < 0.5 ? 1 : 0)));
});

test('min radius removes thin lines but keeps blobs with their spurs', () => {
  const w = 100;
  const m = new Uint8Array(w * 100);
  const fill = (y0, y1, x0, x1, target = m, value = 1) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) target[y * w + x] = value;
  };
  const all = (y0, y1, x0, x1, value) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (m[y * w + x] !== value) return false;
    return true;
  };
  fill(10, 12, 5, 95); // 2 px wide, 90 px long line
  fill(40, 60, 40, 60); // 20 x 20 blob
  fill(45, 47, 60, 90); // thin spur attached to the blob: same component, must stay
  assert.equal(removeThinComponents(m, w, 100, 3, 1), 1);
  assert.ok(all(10, 12, 5, 95, 0));
  assert.ok(all(40, 60, 40, 60, 1) && all(45, 47, 60, 90, 1));

  // also applied to background gaps: a 2 px gap through a dark area is closed
  const g = new Uint8Array(60 * 60).fill(1);
  for (let y = 30; y < 32; y++) for (let x = 0; x < 60; x++) g[y * 60 + x] = 0;
  const p = { ...EXTRACT_DEFAULTS, minArea: 0 };
  assert.ok(cleanup(g, 60, 60, { ...p, minRadius: 3 }).every((v) => v === 1));
  assert.deepEqual(cleanup(g, 60, 60, p), g);
});

test('small specks and pinholes are removed, big regions stay', () => {
  const w = 50;
  const m = new Uint8Array(w * 50);
  for (let y = 0; y < 50; y++) for (let x = 0; x < 25; x++) m[y * w + x] = 1;
  m[10 * w + 40] = 1; // speck in the background
  m[30 * w + 10] = 0; // pinhole in the ink
  const out = cleanup(m, w, 50, { ...EXTRACT_DEFAULTS, minArea: 16 });
  assert.equal(out[10 * w + 40], 0);
  assert.equal(out[30 * w + 10], 1);
  assert.equal(out.reduce((a, b) => a + b, 0), 25 * 50);
});

test('distance transform equals brute force', () => {
  const rand = mulberry32(5);
  const w = 37;
  const h = 23;
  const m = Uint8Array.from({ length: w * h }, () => (rand() < 0.8 ? 1 : 0));
  const d = distanceTransform(m, w, h);
  for (let i = 0; i < m.length; i++) {
    let best = Infinity;
    if (!m[i]) best = 0;
    else {
      for (let j = 0; j < m.length; j++) {
        if (!m[j]) best = Math.min(best, Math.hypot((i % w) - (j % w), Math.floor(i / w) - Math.floor(j / w)));
      }
    }
    assert.ok(Math.abs(d[i] - best) < 1e-4, `pixel ${i}: ${d[i]} vs ${best}`);
  }
});

test('labelling respects 4- and 8-connectivity', () => {
  const m = Uint8Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]); // a diagonal
  assert.equal(label(m, 3, 3, false).count, 3);
  assert.equal(label(m, 3, 3, true).count, 1);
  assert.equal(label(m, 3, 3, false, 0).count, 2);
});

test('gaussian blur preserves the mean and smooths', () => {
  const rand = mulberry32(2);
  const img = Float32Array.from({ length: 40 * 30 }, () => rand());
  const constant = new Float32Array(40 * 30).fill(0.37);
  for (const v of gaussianBlur(constant, 40, 30, 5)) assert.ok(Math.abs(v - 0.37) < 1e-6);
  const blurred = gaussianBlur(img, 40, 30, 2);
  const variance = (a) => {
    const m = a.reduce((s, v) => s + v, 0) / a.length;
    return a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length;
  };
  assert.ok(variance(blurred) < variance(img) / 5);
  assert.deepEqual(Array.from(gaussianBlur(img, 40, 30, 0)), Array.from(img));
});

test('boundary index rules', () => {
  assert.deepEqual([-2, -1, 0, 3, 4, 5].map((i) => reflectIndex(i, 4)), [1, 0, 0, 3, 3, 2]);
  assert.deepEqual([-2, -1, 0, 3, 4, 5].map((i) => mirrorIndex(i, 4)), [2, 1, 0, 3, 2, 1]);
  assert.equal(mirrorIndex(7, 1), 0);
});

test('quantiles, otsu, gray conversion and resize basics', () => {
  assert.deepEqual(quantiles(Float32Array.from([4, 1, 3, 2]), [0, 0.5, 1]), [1, 2.5, 4]);
  const bimodal = Float32Array.from({ length: 1000 }, (_, i) => (i < 400 ? 0.2 : 0.8) + (i % 7) * 0.001);
  const t = otsuThreshold(bimodal);
  assert.ok(t > 0.2 && t < 0.8);
  assert.ok(Math.abs(rgbaToGray(Uint8Array.from([255, 255, 255, 255]), 1, 1)[0] - 1) < 1e-6);
  const ramp = Float32Array.from({ length: 100 * 4 }, (_, i) => (i % 100) / 99);
  const small = resizeBilinear(ramp, 100, 4, 25, 2);
  assert.equal(small.length, 50);
  assert.ok(small[0] < small[12] && small[12] < small[24]);
  assert.ok(Math.abs(small[12] - 0.5) < 0.02);
});
