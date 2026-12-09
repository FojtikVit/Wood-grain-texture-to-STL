import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCycle, mixFilaments, quantiseCounts, visibleLayer } from '../src/core/colormix.js';

test('ratios quantise to the shortest cycle within 3 %', () => {
  assert.deepEqual(quantiseCounts([0.65, 0.35]), [2, 1]);
  assert.deepEqual(quantiseCounts([0.66, 0.33]), [2, 1]);
  assert.deepEqual(quantiseCounts([0.5, 0.5]), [1, 1]);
  assert.deepEqual(quantiseCounts([0.75, 0.25]), [3, 1]);
  assert.deepEqual(quantiseCounts([0.9, 0.1]), [7, 1]); // 87.5 % is within 3 % of 90 %
  assert.deepEqual(quantiseCounts([0.6, 0.4]), [3, 2]);
  assert.deepEqual(quantiseCounts([3, 1]), [3, 1]); // ratios need not sum to 1
});

test('cycles interleave the filaments evenly, as PrusaSlicer does', () => {
  assert.deepEqual(buildCycle([0.65, 0.35]), [0, 1, 0]);
  assert.deepEqual(buildCycle([0.35, 0.65]), [1, 0, 1]);
  assert.deepEqual(buildCycle([0.5, 0.5]), [0, 1]);
  assert.deepEqual(buildCycle([0.75, 0.25]), [0, 0, 1, 0]);
  assert.deepEqual(buildCycle([0.6, 0.4]), [0, 1, 0, 1, 0]);
  assert.deepEqual(buildCycle([1, 0]), [0]);
  assert.deepEqual(buildCycle([0, 1]), [1]);
  assert.deepEqual(buildCycle([0, 0]), []);
});

test('every cycle realises its quantised counts', () => {
  for (let share = 5; share <= 95; share++) {
    const ratios = [share / 100, 1 - share / 100];
    const cycle = buildCycle(ratios);
    const first = cycle.filter((i) => i === 0).length;
    assert.deepEqual([first, cycle.length - first], quantiseCounts(ratios));
    assert.ok(Math.abs(first / cycle.length - ratios[0]) <= 0.03 + 1e-9, `share ${share}`);
    assert.ok(cycle.length <= 64);
  }
});

test('the visible layer changes half a layer below each layer boundary', () => {
  assert.equal(visibleLayer(0.2, 0.2), 0);
  assert.equal(visibleLayer(0.29, 0.2), 0);
  assert.equal(visibleLayer(0.31, 0.2), 1);
  assert.equal(visibleLayer(4.0, 0.2), 19);
  assert.equal(visibleLayer(0.01, 0.2), 0);
});

test('blend colours match the upstream prusa-fdm-mixer (v7)', () => {
  const mix = (...parts) => mixFilaments(parts.map(([hex, ratio]) => ({ hex, ratio })));
  assert.equal(mix(['#d8b27c', 0.65], ['#6e4423', 0.35]), '#9c774c');
  assert.equal(mix(['#ffffff', 0.5], ['#000000', 0.5]), '#3c3c3c');
  assert.equal(mix(['#009bc3', 0.25], ['#f6b921', 0.75]), '#9da835');
  assert.equal(mix(['#c9378c', 0.5], ['#009bc3', 0.5]), '#4a5e94');
  assert.equal(mix(['#ead7ae', 0.9], ['#2b211c', 0.1]), '#cab78d');
  assert.equal(mix(['#ff0000', 1], ['#0000ff', 0]), '#ff0000');
  assert.throws(() => mixFilaments([]));
});
