// 3MF export with PrusaSlicer ColorMix metadata.
//
// The archive is printer-neutral: it carries the mesh, two physical filament
// colours and one virtual ("full spectrum") extruder that alternates them by
// layer. Every triangle is painted with that virtual extruder through
// `slic3rpe:mmu_segmentation`, because PrusaSlicer remaps painted states (but
// not plain object extruder numbers) when the target printer has more tools
// than the file. No printer, print or filament presets are included.
//
// The paint uses only the whole-triangle encoding that painting version 1
// already had, so the file declares version 1 and PrusaSlicer releases from
// before ColorMix can still open it (they show the model without the mix).

import { zipSync } from 'fflate';
import { mixFilaments } from './colormix.js';

const MODEL_CONTENT_TYPE = 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml';
const CORE_NAMESPACE = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const PRUSA_NAMESPACE = 'http://schemas.slic3r.org/3mf/2017/06';
const THUMBNAIL_PATH = 'Metadata/thumbnail.png';

// Where the slab's centre is placed. PrusaSlicer re-centres files without
// project settings on the bed; this spot is also on the bed of every current
// multi-tool Prusa printer for slicers that keep the stored position.
export const BED_CENTRE_MM = Object.freeze([125, 105]);

const escapeXml = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const normalizeHex = (hex) => `#${hex.replace('#', '').toUpperCase().padEnd(6, '0').slice(0, 6)}`;

/**
 * PrusaSlicer's serialised paint state for a whole (unsplit) triangle.
 * Reference: TriangleSelector::serialize in PrusaSlicer 2.9.6.
 */
export function encodeTriangleState(state) {
  if (!Number.isInteger(state) || state < 0 || state > 255) {
    throw new Error('PrusaSlicer paint supports extruder states 0-255.');
  }
  if (state < 3) return (state * 4).toString(16).toUpperCase();
  if (state <= 16) return `${(state - 3).toString(16)}C`.toUpperCase();
  return `${(state - 17).toString(16).padStart(2, '0')}EC`.toUpperCase();
}

/**
 * ColorMix recipe stored as Metadata/Prusa_Slicer_full_spectrum.json.
 * Extruders 1 and 2 are the physical filaments, extruder 3 is their mix.
 * @param {{colors: [string, string], ratios: [number, number]}} mix
 */
export function fullSpectrumConfig(mix) {
  const colors = mix.colors.map(normalizeHex);
  const total = mix.ratios[0] + mix.ratios[1];
  const ratios = mix.ratios.map((r) => Math.round((r / total) * 10000) / 10000);
  const blend = mixFilaments(colors.map((hex, i) => ({ hex, ratio: ratios[i] })));
  return {
    physical_extruders: colors.map((color, i) => ({ color, id: i + 1 })),
    version: 1,
    virtual_extruders: [
      {
        color: normalizeHex(blend),
        components: ratios.map((ratio, i) => ({ extruder: i + 1, ratio })).filter((c) => c.ratio > 0),
        id: 3,
        kind: 'fullspectrum',
      },
    ],
  };
}

const num = (v) => String(Math.round(v * 1e4) / 1e4);

function modelXml(mesh, name, paint) {
  const { positions, indices, size } = mesh;
  const encoder = new TextEncoder();
  const chunks = [];
  let pending = [];
  const flush = () => {
    if (pending.length) chunks.push(encoder.encode(pending.join('')));
    pending = [];
  };
  const push = (text) => {
    pending.push(text);
    if (pending.length >= 4096) flush();
  };

  const tx = BED_CENTRE_MM[0] - size[0] / 2;
  const ty = BED_CENTRE_MM[1] - size[1] / 2;
  const title = escapeXml(name);
  push(`<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="${CORE_NAMESPACE}" xmlns:slic3rpe="${PRUSA_NAMESPACE}">
 <metadata name="slic3rpe:Version3mf">1</metadata>
 <metadata name="slic3rpe:MmPaintingVersion">1</metadata>
 <metadata name="Title">${title}</metadata>
 <metadata name="Description">Wood grain relief slab for ColorMix printing</metadata>
 <metadata name="Application">Wood Grain Studio</metadata>
 <resources>
  <object id="1" type="model" name="${title}">
   <mesh>
    <vertices>
`);
  for (let i = 0; i < positions.length; i += 3) {
    push(`<vertex x="${num(positions[i])}" y="${num(positions[i + 1])}" z="${num(positions[i + 2])}"/>\n`);
  }
  push('    </vertices>\n    <triangles>\n');
  const attribute = paint ? ` slic3rpe:mmu_segmentation="${paint}"` : '';
  for (let i = 0; i < indices.length; i += 3) {
    push(`<triangle v1="${indices[i]}" v2="${indices[i + 1]}" v3="${indices[i + 2]}"${attribute}/>\n`);
  }
  push(`    </triangles>
   </mesh>
  </object>
 </resources>
 <build>
  <item objectid="1" printable="1" transform="1 0 0 0 1 0 0 0 1 ${num(tx)} ${num(ty)} 0"/>
 </build>
</model>
`);
  flush();

  let length = 0;
  for (const chunk of chunks) length += chunk.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * @param {{positions: Float32Array, indices: Uint32Array, size: number[]}} mesh
 * @param {object} options
 * @param {string} options.name object name shown in the slicer
 * @param {{colors: [string, string], ratios: [number, number]}} [options.mix]
 *   ColorMix recipe; omit for a plain single-material 3MF
 * @param {Uint8Array} [options.thumbnail] PNG bytes
 * @returns {Uint8Array} the .3mf archive
 */
export function build3mf(mesh, { name = 'wood-grain', mix, thumbnail } = {}) {
  const text = (s) => new TextEncoder().encode(s);
  const hasThumbnail = thumbnail && thumbnail.length > 0;
  const files = {
    '[Content_Types].xml': text(`<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="${MODEL_CONTENT_TYPE}"/>
 <Default Extension="png" ContentType="image/png"/>
 <Default Extension="json" ContentType="application/json"/>
</Types>
`),
    '_rels/.rels': text(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>${
   hasThumbnail
     ? `\n <Relationship Target="/${THUMBNAIL_PATH}" Id="rel1" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"/>`
     : ''
 }
</Relationships>
`),
    '3D/3dmodel.model': modelXml(mesh, name, mix ? encodeTriangleState(3) : null),
  };
  if (hasThumbnail) files[THUMBNAIL_PATH] = [thumbnail, { level: 0 }];
  if (mix) {
    files['Metadata/Prusa_Slicer_full_spectrum.json'] = text(JSON.stringify(fullSpectrumConfig(mix), null, 4));
  }
  return zipSync(files, { level: 6 });
}
