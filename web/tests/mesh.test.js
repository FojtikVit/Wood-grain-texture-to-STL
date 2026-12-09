import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSlabMesh, encodeBinaryStl, stlByteLength, triangleCount } from '../src/core/mesh.js';

/** Closed, consistently wound surface: every directed edge has exactly one opposite twin. */
function isWatertight({ indices }) {
  const edges = new Map();
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const key = `${indices[t + k]}>${indices[t + ((k + 1) % 3)]}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  for (const [key, count] of edges) {
    const [a, b] = key.split('>');
    if (count !== 1 || edges.get(`${b}>${a}`) !== 1) return false;
  }
  return true;
}

function volume({ positions, indices }) {
  let v = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    v +=
      positions[a] * (positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1]) -
      positions[a + 1] * (positions[b] * positions[c + 2] - positions[b + 2] * positions[c]) +
      positions[a + 2] * (positions[b] * positions[c + 1] - positions[b + 1] * positions[c]);
  }
  return v / 6;
}

function bounds({ positions }) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    min[i % 3] = Math.min(min[i % 3], positions[i]);
    max[i % 3] = Math.max(max[i % 3], positions[i]);
  }
  return { min, max };
}

test('small mesh is watertight with the right bounds', () => {
  const z = Float32Array.from([0, 0.5, 1, 0.25, 0.75, 0, 1, 1, 1, 0, 0, 0], (v) => 2 + 4 * v);
  const mesh = buildSlabMesh(z, 3, 4, 20);
  assert.ok(isWatertight(mesh));
  assert.ok(volume(mesh) > 0);
  assert.deepEqual(bounds(mesh), { min: [0, 0, 0], max: [20, 30, 6] });
  assert.deepEqual(mesh.size, [20, 30, 6]);
  assert.equal(mesh.indices.length / 3, triangleCount(3, 4));
});

test('volume of a flat slab is exact', () => {
  const mesh = buildSlabMesh(new Float32Array(7 * 5).fill(2), 7, 5, 60);
  assert.ok(isWatertight(mesh));
  assert.ok(Math.abs(volume(mesh) - 60 * 40 * 2) < 1e-3);
});

test('random terrain stays watertight and outward facing', () => {
  let seed = 3;
  const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const z = Float32Array.from({ length: 9 * 6 }, () => 1 + rand());
  const mesh = buildSlabMesh(z, 9, 6, 100);
  assert.ok(isWatertight(mesh));
  assert.ok(volume(mesh) > 100 * 62.5 * 1);
});

test('the texture is not mirrored: image top-left is at min x, max y', () => {
  const z = new Float32Array(16).fill(1);
  z[0] = 2;
  const { positions } = buildSlabMesh(z, 4, 4, 30);
  let top = 0;
  for (let i = 0; i < positions.length; i += 3) if (positions[i + 2] > positions[top + 2]) top = i;
  assert.deepEqual([positions[top], positions[top + 1]], [0, 30]);
});

test('binary STL layout', () => {
  const mesh = buildSlabMesh(new Float32Array(4 * 3).fill(1.5), 4, 3, 30);
  const stl = encodeBinaryStl(mesh, 'unit test');
  const view = new DataView(stl.buffer);
  const count = view.getUint32(80, true);
  assert.equal(count, mesh.indices.length / 3);
  assert.equal(stl.length, 84 + 50 * count);
  assert.equal(stl.length, stlByteLength(4, 3));
  assert.equal(new TextDecoder().decode(stl.slice(0, 9)), 'unit test');
  // first facet is on the flat top: normal +z, unit length
  assert.deepEqual([view.getFloat32(84, true), view.getFloat32(88, true), view.getFloat32(92, true)], [0, 0, 1]);
  for (let t = 0; t < count; t++) {
    const o = 84 + 50 * t;
    const length = Math.hypot(view.getFloat32(o, true), view.getFloat32(o + 4, true), view.getFloat32(o + 8, true));
    assert.ok(Math.abs(length - 1) < 1e-5);
  }
});

test('grids smaller than 2 x 2 are rejected', () => {
  assert.throws(() => buildSlabMesh(new Float32Array(3), 3, 1, 10));
});
