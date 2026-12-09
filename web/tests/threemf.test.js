import assert from 'node:assert/strict';
import test from 'node:test';
import { unzipSync } from 'fflate';
import { buildSlabMesh } from '../src/core/mesh.js';
import { BED_CENTRE_MM, build3mf, encodeTriangleState, fullSpectrumConfig } from '../src/core/threemf.js';

const mesh = buildSlabMesh(Float32Array.from({ length: 6 * 4 }, (_, i) => 2 + (i % 5) * 0.25), 6, 4, 50);
const mix = { colors: ['#d8b27c', '#6E4423'], ratios: [0.65, 0.35] };
const text = (bytes) => new TextDecoder().decode(bytes);

test('whole-triangle paint states use PrusaSlicer’s encoding', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 16, 17, 18].map(encodeTriangleState), ['0', '4', '8', '0C', '1C', 'DC', '00EC', '01EC']);
  assert.throws(() => encodeTriangleState(256));
  assert.throws(() => encodeTriangleState(1.5));
});

test('ColorMix recipe: two physical filaments and their mix as extruder 3', () => {
  assert.deepEqual(fullSpectrumConfig(mix), {
    physical_extruders: [
      { color: '#D8B27C', id: 1 },
      { color: '#6E4423', id: 2 },
    ],
    version: 1,
    virtual_extruders: [
      {
        color: '#9C774C',
        components: [
          { extruder: 1, ratio: 0.65 },
          { extruder: 2, ratio: 0.35 },
        ],
        id: 3,
        kind: 'fullspectrum',
      },
    ],
  });
  assert.deepEqual(fullSpectrumConfig({ colors: mix.colors, ratios: [2, 1] }).virtual_extruders[0].components, [
    { extruder: 1, ratio: 0.6667 },
    { extruder: 2, ratio: 0.3333 },
  ]);
});

test('archive holds a valid, fully painted model', () => {
  const zip = unzipSync(build3mf(mesh, { name: 'oak & "ash" <1>', mix, thumbnail: Uint8Array.from([0x89, 0x50, 0x4e, 0x47]) }));
  assert.deepEqual(Object.keys(zip).sort(), [
    '3D/3dmodel.model',
    'Metadata/Prusa_Slicer_full_spectrum.json',
    'Metadata/thumbnail.png',
    '[Content_Types].xml',
    '_rels/.rels',
  ]);
  const model = text(zip['3D/3dmodel.model']);
  assert.match(model, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<model unit="millimeter"/);
  assert.match(model, /name="oak &amp; &quot;ash&quot; &lt;1&gt;"/);
  assert.equal(model.match(/<vertex /g).length, mesh.positions.length / 3);
  assert.equal(model.match(/<triangle /g).length, mesh.indices.length / 3);
  assert.equal(model.match(/slic3rpe:mmu_segmentation="0C"/g).length, mesh.indices.length / 3);

  // geometry survives the round trip
  const vertices = [...model.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].flatMap((m) => m.slice(1, 4).map(Number));
  vertices.forEach((v, i) => assert.ok(Math.abs(v - mesh.positions[i]) < 1e-4));
  const triangles = [...model.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)].flatMap((m) => m.slice(1, 4).map(Number));
  assert.deepEqual(triangles, Array.from(mesh.indices));

  // the slab is centred on the documented bed position
  const [tx, ty, tz] = model.match(/transform="1 0 0 0 1 0 0 0 1 ([^"]+)"/)[1].split(' ').map(Number);
  assert.deepEqual([tx + mesh.size[0] / 2, ty + mesh.size[1] / 2, tz], [...BED_CENTRE_MM, 0]);

  assert.match(text(zip['_rels/.rels']), /Target="\/3D\/3dmodel.model"/);
  assert.match(text(zip['_rels/.rels']), /Target="\/Metadata\/thumbnail.png"/);
  assert.deepEqual(JSON.parse(text(zip['Metadata/Prusa_Slicer_full_spectrum.json'])), fullSpectrumConfig(mix));
});

test('plain export has no paint, recipe or thumbnail', () => {
  const zip = unzipSync(build3mf(mesh, { name: 'plain' }));
  assert.deepEqual(Object.keys(zip).sort(), ['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels']);
  assert.doesNotMatch(text(zip['3D/3dmodel.model']), /mmu_segmentation=/);
  assert.doesNotMatch(text(zip['_rels/.rels']), /thumbnail/);
});
