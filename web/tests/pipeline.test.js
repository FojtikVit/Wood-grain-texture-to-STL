import assert from 'node:assert/strict';
import test from 'node:test';
import { unzipSync } from 'fflate';
import { CONTROLS, DEFAULT_SETTINGS, sanitizeSettings, toPipelineParams, workingSize } from '../src/controls.js';
import { EXTRACT_DEFAULTS } from '../src/core/extract.js';
import { stlByteLength } from '../src/core/mesh.js';
import { renderHeightMap, renderPrintPreview } from '../src/core/preview.js';
import { RELIEF_DEFAULTS } from '../src/core/relief.js';
import { SAMPLE_STYLES, generateWood } from '../src/core/sample.js';
import { Pipeline } from '../src/pipeline.js';

const W = 240;
const H = 360;
const sample = generateWood(W, H, { seed: 7, style: 'wavy' });
const params = (overrides = {}, size = [W, H]) => toPipelineParams({ ...DEFAULT_SETTINGS, ...overrides }, ...size);

test('samples are deterministic, opaque and differ by style and seed', () => {
  assert.deepEqual(generateWood(W, H, { seed: 7, style: 'wavy' }), sample);
  assert.notDeepEqual(generateWood(W, H, { seed: 8, style: 'wavy' }), sample);
  for (const style of SAMPLE_STYLES) {
    const pixels = generateWood(64, 96, { seed: 3, style });
    assert.equal(pixels.length, 64 * 96 * 4);
    assert.ok(pixels.every((v, i) => i % 4 !== 3 || v === 255));
    assert.ok(new Set(pixels.filter((_, i) => i % 4 === 0)).size > 20, `${style} is flat`);
  }
  assert.throws(() => generateWood(8, 8, { style: 'nope' }));
});

test('the default UI settings equal the library defaults', () => {
  const p = params({ minRadius: 0 }, [300, 200]);
  assert.deepEqual({ ...EXTRACT_DEFAULTS, ...p.extract, flattenSigma: null }, EXTRACT_DEFAULTS);
  assert.equal(p.extract.flattenSigma, 0.05 * 200);
  assert.deepEqual({ ...RELIEF_DEFAULTS, ...p.relief }, RELIEF_DEFAULTS);
});

test('settings are sanitised when restored', () => {
  assert.deepEqual(sanitizeSettings(null), DEFAULT_SETTINGS);
  const s = sanitizeSettings({ widthMm: 9999, slope: 'x', method: 'evil', clahe: 'yes', colorA: 'red', colorB: '#ABCDEF', bogus: 1 });
  assert.equal(s.widthMm, CONTROLS.find((c) => c.key === 'widthMm').max);
  assert.equal(s.slope, DEFAULT_SETTINGS.slope);
  assert.equal(s.method, 'otsu');
  assert.equal(s.clahe, true);
  assert.equal(s.colorA, DEFAULT_SETTINGS.colorA);
  assert.equal(s.colorB, '#abcdef');
  assert.equal('bogus' in s, false);
});

test('working size never enlarges and keeps the aspect ratio', () => {
  assert.deepEqual(workingSize(640, 960, 1000), { w: 640, h: 960 });
  assert.deepEqual(workingSize(4000, 3000, 1000), { w: 1000, h: 750 });
  assert.deepEqual(workingSize(3000, 4000, 600), { w: 450, h: 600 });
});

test('pipeline produces a mask and a relief, and reuses cached stages', () => {
  const pipeline = new Pipeline();
  assert.throws(() => pipeline.run(params()), /No image/);
  assert.throws(() => pipeline.mesh(), /Nothing to export/);
  pipeline.setSource(sample, W, H);

  let early = null;
  const first = pipeline.run(params({ meshSize: 120 }), (mask) => (early = mask));
  assert.equal(early, first.mask);
  assert.deepEqual([first.mask.w, first.mask.h], [W, H]);
  assert.ok(first.mask.fill > 0.15 && first.mask.fill < 0.85);
  assert.ok(first.mask.log.some((line) => line.startsWith('otsu threshold')));
  assert.deepEqual([first.relief.nx, first.relief.ny], [80, 120]);
  assert.equal(first.relief.widthMm, 100);
  assert.ok(Math.abs(first.relief.depthMm - (100 * 119) / 79) < 1e-9);
  assert.ok(first.relief.min >= 2 - 1e-5 && first.relief.max <= 4 + 1e-5);

  // a relief-only change keeps the mask object, a mask change replaces it
  const second = pipeline.run(params({ meshSize: 120, slope: 1.2 }));
  assert.equal(second.mask.mask, first.mask.mask);
  assert.notDeepEqual(second.relief.z, first.relief.z);
  assert.deepEqual(second.mask.log, first.mask.log);
  const third = pipeline.run(params({ meshSize: 120, slope: 1.2, minRadius: 0 }));
  assert.notEqual(third.mask.mask, first.mask.mask);

  // a smaller working resolution shrinks the mask
  const small = pipeline.run(params({ workSize: 600, meshSize: 120 }, [W, H]));
  assert.deepEqual([small.mask.w, small.mask.h], [W, H]); // 360 px is below every option
});

test('large photos are reduced to the working resolution', () => {
  const pipeline = new Pipeline();
  const big = generateWood(700, 1050, { seed: 2, style: 'cathedral' });
  pipeline.setSource(big, 700, 1050);
  const { w, h } = workingSize(700, 1050, 600);
  const out = pipeline.run(params({ workSize: 600, meshSize: 100 }, [w, h]));
  assert.deepEqual([out.mask.w, out.mask.h], [400, 600]);
  assert.deepEqual([out.relief.nx, out.relief.ny], [67, 100]);
});

test('exports come from the latest relief', () => {
  const pipeline = new Pipeline();
  pipeline.setSource(sample, W, H);
  const { relief } = pipeline.run(params({ meshSize: 100 }));
  const stl = pipeline.exportStl('test');
  assert.equal(stl.length, stlByteLength(relief.nx, relief.ny));
  const zip = unzipSync(pipeline.export3mf({ name: 'test', mix: { colors: ['#d8b27c', '#6e4423'], ratios: [0.65, 0.35] } }));
  assert.ok(zip['3D/3dmodel.model'].length > 10_000);
  assert.ok(zip['Metadata/Prusa_Slicer_full_spectrum.json']);
});

test('flat previews colour every point by its visible layer', () => {
  // a ramp from 0.25 mm to 1.05 mm crosses layers 0..4 at 0.2 mm
  const nx = 80;
  const z = Float32Array.from({ length: nx * 4 }, (_, i) => 0.25 + ((i % nx) / (nx - 1)) * 0.8);
  const colors = ['#ff0000', '#0000ff'];
  const { data, width, height } = renderPrintPreview(z, nx, 4, { layerHeight: 0.2, cycle: [0, 1, 0], colors, pitchMm: 1, maxSize: 512 });
  assert.deepEqual([width, height], [nx, 4]);
  const isRed = (x) => data[(nx + x) * 4] > data[(nx + x) * 4 + 2];
  // z = 0.25 -> layer 0 (red), 0.31..0.5 -> layer 1 (blue), 0.51..0.7 -> layer 2 (red), then layer 3 = cycle[0] (red)
  assert.equal(isRed(0), true);
  assert.equal(isRed(15), false); // z = 0.40
  assert.equal(isRed(35), true); // z = 0.60
  assert.equal(isRed(55), true); // z = 0.81
  assert.equal(isRed(79), false); // z = 1.05 -> layer 4 = cycle[1]

  const map = renderHeightMap(z, nx, 4);
  assert.equal(map.data[0], 0);
  assert.equal(map.data[(nx - 1) * 4], 255);
  const shrunk = renderPrintPreview(z, nx, 4, { layerHeight: 0.2, cycle: [0], colors, pitchMm: 1, maxSize: 20 });
  assert.deepEqual([shrunk.width, shrunk.height], [20, 1]);
});
