// The JS port must reproduce the Python `woodtex` package. The fixtures hold
// the Python results for a synthetic image (see fixtures/make_fixtures.py).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { extractMask } from '../src/core/extract.js';
import { computeRelief } from '../src/core/relief.js';

const dir = new URL('./fixtures/', import.meta.url);
const meta = JSON.parse(fs.readFileSync(new URL('parity.json', dir)));
const floats = (name) => {
  const bytes = fs.readFileSync(new URL(name, dir));
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
};
const unpackBits = (name, count) => {
  const bytes = fs.readFileSync(new URL(name, dir));
  return Uint8Array.from({ length: count }, (_, i) => (bytes[i >> 3] >> (7 - (i & 7))) & 1);
};
const camel = (params) =>
  Object.fromEntries(
    Object.entries(params).map(([key, value]) => [
      { amplitude_mm: 'amplitudeMm', width_mm: 'widthMm' }[key] ?? key.replace(/_(\w)/g, (_, c) => c.toUpperCase()),
      value,
    ]),
  );

const { width, height } = meta;
const gray = floats('gray.f32');

for (const [name, expected] of Object.entries(meta.cases)) {
  test(`mask matches Python: ${name}`, () => {
    const result = extractMask(gray, width, height, camel(expected.extract));
    const reference = unpackBits(`${name}.mask`, width * height);
    let different = 0;
    for (let i = 0; i < reference.length; i++) different += reference[i] !== result.mask[i];
    assert.equal(result.method, expected.method);
    // identical on the reference platform; a few borderline pixels may flip elsewhere
    assert.ok(different <= reference.length * 0.002, `${different} of ${reference.length} mask pixels differ`);
    assert.ok(Math.abs(result.fillFraction - expected.fill) < 0.003);
  });

  test(`relief matches Python: ${name}`, () => {
    const mask = unpackBits(`${name}.mask`, width * height);
    const relief = computeRelief(mask, width, height, camel(expected.relief));
    const reference = floats(`${name}.z.f32`);
    assert.deepEqual([relief.ny, relief.nx], expected.z_shape);
    let worst = 0;
    for (let i = 0; i < reference.length; i++) worst = Math.max(worst, Math.abs(reference[i] - relief.z[i]));
    assert.ok(worst < 1e-4, `heights differ by up to ${worst} mm`);
  });
}
