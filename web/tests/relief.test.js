import assert from 'node:assert/strict';
import test from 'node:test';
import { computeRelief, meshGridSize, signedDistance } from '../src/core/relief.js';

const columns = (w, h, ranges) => {
  const m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (const [x0, x1] of ranges) for (let x = x0; x < x1; x++) m[y * w + x] = 1;
  return m;
};
const near = (a, b, tolerance) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not within ${tolerance} of ${b}`);

test('signed distance: sign and half-pixel contour', () => {
  const sd = signedDistance(columns(40, 20, [[10, 20]]), 40, 20);
  assert.ok(sd[5 * 40 + 15] > 0 && sd[5 * 40 + 30] < 0);
  near(sd[5 * 40 + 10], 0.5, 1e-6);
  near(sd[5 * 40 + 9], -0.5, 1e-6);
});

test('heights stay in the band, contours sit in its middle', () => {
  const w = 200;
  const m = columns(w, 40, [[20, 24], [100, 180]]);
  const { z, min, max } = computeRelief(m, w, 40, { widthMm: 50, baseMm: 2, slope: 0.5, amplitudeMm: 1, meshSize: null });
  assert.ok(min >= 2 - 1e-6 && max <= 4 + 1e-6);
  near(z[10 * w + 140], 4, 0.01); // wide ink saturates into a plateau
  near(z[10 * w + 60], 2, 0.01); // wide background saturates into a valley
  near(z[10 * w + 22], 3 + Math.tanh(0.5 * 0.375), 0.02); // a 1 mm line is only a shallow bump
  near(z[10 * w + 20], 3, 0.15); // contour pixels are near the middle
});

test('the same local width gives the same height whatever else is in the image', () => {
  const w = 200;
  const a = computeRelief(columns(w, 60, [[20, 24]]), w, 60, { widthMm: 50, meshSize: null }).z;
  const b = computeRelief(columns(w, 60, [[20, 24], [100, 190]]), w, 60, { widthMm: 50, meshSize: null }).z;
  for (let y = 0; y < 60; y++) for (let x = 15; x < 30; x++) near(a[y * w + x], b[y * w + x], 1e-6);
});

test('invert mirrors the relief around the middle of the band; mesh size limits the grid', () => {
  const m = columns(160, 80, [[40, 120]]);
  const a = computeRelief(m, 160, 80, { widthMm: 40, meshSize: 80 });
  const b = computeRelief(m, 160, 80, { widthMm: 40, meshSize: 80, invert: true });
  assert.deepEqual([a.nx, a.ny], [80, 40]);
  for (let i = 0; i < a.z.length; i++) near(a.z[i] + b.z[i], 2 * (2 + 1), 1e-5);
  assert.deepEqual(meshGridSize(695, 1400, 400), { nx: 199, ny: 400 });
  assert.deepEqual(meshGridSize(300, 200, 400), { nx: 300, ny: 200 });
  assert.deepEqual(meshGridSize(300, 200, null), { nx: 300, ny: 200 });
});
