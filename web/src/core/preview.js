// Flat previews of a height grid as RGBA pixels (used for the 3MF thumbnail
// and the PNG downloads).

import { hexToRgb, visibleLayer } from './colormix.js';

function hillshade(z, nx, ny, x, y, pitchMm, exaggeration) {
  const x0 = Math.max(0, x - 1);
  const x1 = Math.min(nx - 1, x + 1);
  const y0 = Math.max(0, y - 1);
  const y1 = Math.min(ny - 1, y + 1);
  const gx = ((z[y * nx + x1] - z[y * nx + x0]) / ((x1 - x0) * pitchMm)) * exaggeration;
  const gy = ((z[y1 * nx + x] - z[y0 * nx + x]) / ((y1 - y0) * pitchMm)) * exaggeration;
  // light from the upper left, 45 degrees above the horizon
  const length = Math.hypot(gx, gy, 1);
  return Math.max(0, (0.5 * gx + 0.5 * gy + 0.7071) / length);
}

/**
 * Top-down picture of the print: every point takes the colour of the filament
 * of the layer that is visible there.
 * @param {Float32Array} z heights in mm, row 0 = image top
 * @param {object} options
 * @param {number} options.layerHeight mm
 * @param {number[]} options.cycle filament index per layer, repeating
 * @param {string[]} options.colors filament colours (hex)
 * @param {number} options.pitchMm grid spacing
 * @param {number} [options.maxSize] longest output side in px
 * @returns {{data: Uint8ClampedArray, width: number, height: number}}
 */
export function renderPrintPreview(z, nx, ny, { layerHeight, cycle, colors, pitchMm, maxSize = 512 }) {
  const scale = Math.min(1, maxSize / Math.max(nx, ny));
  const width = Math.max(1, Math.round(nx * scale));
  const height = Math.max(1, Math.round(ny * scale));
  const rgb = colors.map(hexToRgb);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let py = 0; py < height; py++) {
    const y = Math.min(ny - 1, Math.floor(((py + 0.5) * ny) / height));
    for (let px = 0; px < width; px++) {
      const x = Math.min(nx - 1, Math.floor(((px + 0.5) * nx) / width));
      const layer = visibleLayer(z[y * nx + x], layerHeight);
      const c = rgb[cycle[layer % cycle.length]];
      const shade = 0.8 + 0.28 * hillshade(z, nx, ny, x, y, pitchMm, 1.5);
      const o = (py * width + px) * 4;
      data[o] = c.r * shade;
      data[o + 1] = c.g * shade;
      data[o + 2] = c.b * shade;
      data[o + 3] = 255;
    }
  }
  return { data, width, height };
}

/** Grayscale height map: black = lowest point, white = highest. */
export function renderHeightMap(z, nx, ny) {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < z.length; i++) {
    if (z[i] < min) min = z[i];
    if (z[i] > max) max = z[i];
  }
  const range = max > min ? max - min : 1;
  const data = new Uint8ClampedArray(nx * ny * 4);
  for (let i = 0; i < z.length; i++) {
    const v = ((z[i] - min) / range) * 255;
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  return { data, width: nx, height: ny };
}
