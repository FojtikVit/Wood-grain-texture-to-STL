// Step 2: binary mask -> surface heights in mm (signed-distance relief).
//
// Every point's height depends only on its distance to the nearest grain
// contour, in physical units:
//
//     z = base + A + A * tanh(slope * d / A)
//
// d = signed distance in mm (positive inside the dark grain), slope = mm of
// height per mm of distance, A = saturation amplitude in mm. Nothing is
// normalised per image, so the same local width always gives the same depth.

import { resizeBilinear } from './filters.js';
import { distanceTransform } from './morphology.js';

export const RELIEF_DEFAULTS = Object.freeze({
  widthMm: 100, // model width; the depth follows the image aspect ratio
  baseMm: 2, // flat slab under the texture
  slope: 0.5, // mm of height per mm of distance from the contour
  amplitudeMm: 1, // saturation amplitude; the texture band is 2 x this
  invert: false, // raise the light background instead of the dark grain
  meshSize: 400, // longest side of the mesh grid in vertices (null = image resolution)
});

/** Pixel distance to the contour: positive inside ink, negative outside. */
export function signedDistance(mask, w, h) {
  const inside = distanceTransform(mask, w, h, false);
  const outside = distanceTransform(mask, w, h, true);
  const out = new Float32Array(mask.length);
  for (let i = 0; i < out.length; i++) out[i] = mask[i] ? inside[i] - 0.5 : -(outside[i] - 0.5);
  return out;
}

/** Grid size after limiting the longest side to `meshSize` vertices. */
export function meshGridSize(w, h, meshSize) {
  if (!meshSize || Math.max(w, h) <= meshSize) return { nx: w, ny: h };
  const scale = meshSize / Math.max(w, h);
  return { nx: Math.max(2, Math.round(w * scale)), ny: Math.max(2, Math.round(h * scale)) };
}

/**
 * Heights for a signed-distance field (so the distance transform can be cached).
 * @returns {{z: Float32Array, nx: number, ny: number, pitchMm: number, min: number, max: number}}
 *   `z` is row-major with row 0 = image top.
 */
export function reliefFromDistance(distancePx, w, h, params = {}) {
  const p = { ...RELIEF_DEFAULTS, ...params };
  const pitch = p.widthMm / (w - 1);
  const a = Math.max(p.amplitudeMm, 1e-6);
  const sign = p.invert ? -1 : 1;
  const k = (sign * p.slope * pitch) / a;
  const field = new Float32Array(distancePx.length);
  for (let i = 0; i < field.length; i++) field[i] = a * Math.tanh(k * distancePx[i]);
  const { nx, ny } = meshGridSize(w, h, p.meshSize);
  const z = nx === w && ny === h ? field : resizeBilinear(field, w, h, nx, ny);
  let min = Infinity;
  let max = -Infinity;
  const offset = p.baseMm + a;
  for (let i = 0; i < z.length; i++) {
    z[i] += offset;
    if (z[i] < min) min = z[i];
    if (z[i] > max) max = z[i];
  }
  return { z, nx, ny, pitchMm: pitch, min, max };
}

export function computeRelief(mask, w, h, params = {}) {
  return reliefFromDistance(signedDistance(mask, w, h), w, h, params);
}
