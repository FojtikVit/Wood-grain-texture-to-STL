// Contrast Limited Adaptive Histogram Equalization, a port of
// skimage.exposure.equalize_adapthist (itself adapted from Karel Zuiderveld's
// Graphics Gems IV code) for 2-D grayscale images.

import { mirrorIndex } from './filters.js';

const NR_OF_GRAY = 1 << 14;
const NBINS = 256;

function clipHistogram(hist, clipLimit) {
  const n = hist.length;
  let excess = 0;
  for (let i = 0; i < n; i++) {
    if (hist[i] > clipLimit) {
      excess += hist[i] - clipLimit;
      hist[i] = clipLimit;
    }
  }
  const binIncr = Math.floor(excess / n);
  const upper = clipLimit - binIncr;
  for (let i = 0; i < n; i++) {
    if (hist[i] < upper) {
      hist[i] += binIncr;
      excess -= binIncr;
    }
  }
  for (let i = 0; i < n; i++) {
    if (hist[i] >= upper && hist[i] < clipLimit) {
      excess += hist[i] - clipLimit;
      hist[i] = clipLimit;
    }
  }
  while (excess > 0) {
    const before = excess;
    for (let index = 0; index < n; index++) {
      let under = 0;
      for (let i = 0; i < n; i++) if (hist[i] < clipLimit) under++;
      const step = Math.max(1, Math.floor(under / excess));
      for (let j = index; j < n; j += step) {
        if (hist[j] < clipLimit) {
          hist[j]++;
          excess--;
        }
      }
      if (excess <= 0) break;
    }
    if (before === excess) break;
  }
}

/**
 * @param {Float32Array} src image in [0, 1]
 * @returns {Float32Array} equalized image rescaled to [0, 1]
 */
export function equalizeAdapthist(src, w, h, clipLimit = 0.01) {
  const size = w * h;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < size; i++) {
    const v = Math.min(65535, Math.max(0, Math.round(src[i] * 65535)));
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const range = max > min ? max - min : 1;
  const binSize = 1 + Math.floor(NR_OF_GRAY / NBINS);

  const kh = Math.max(h >> 3, 1);
  const kw = Math.max(w >> 3, 1);
  const padTop = kh >> 1;
  const padLeft = kw >> 1;
  const ph = h + padTop + ((kh - (h % kh)) % kh) + Math.ceil(kh / 2);
  const pw = w + padLeft + ((kw - (w % kw)) % kw) + Math.ceil(kw / 2);

  // padded image of histogram-bin indices
  const bins = new Uint8Array(pw * ph);
  const xIndex = new Int32Array(pw);
  for (let x = 0; x < pw; x++) xIndex[x] = mirrorIndex(x - padLeft, w);
  for (let y = 0; y < ph; y++) {
    const row = mirrorIndex(y - padTop, h) * w;
    for (let x = 0; x < pw; x++) {
      const u16 = Math.min(65535, Math.max(0, Math.round(src[row + xIndex[x]] * 65535)));
      const level = Math.round(((u16 - min) / range) * (NR_OF_GRAY - 1));
      bins[y * pw + x] = Math.floor(level / binSize);
    }
  }

  // grey-level mapping of every contextual region
  const nhy = Math.floor(ph / kh) - 1;
  const nhx = Math.floor(pw / kw) - 1;
  const kernelElements = kh * kw;
  const clim = clipLimit > 0 ? Math.max(1, Math.floor(clipLimit * kernelElements)) : kernelElements;
  const maps = new Int32Array(nhy * nhx * NBINS);
  const hist = new Int32Array(NBINS);
  const scale = (NR_OF_GRAY - 1) / kernelElements;
  for (let by = 0; by < nhy; by++) {
    for (let bx = 0; bx < nhx; bx++) {
      hist.fill(0);
      const y0 = padTop + by * kh;
      const x0 = padLeft + bx * kw;
      for (let y = y0; y < y0 + kh; y++) {
        const row = y * pw;
        for (let x = x0; x < x0 + kw; x++) hist[bins[row + x]]++;
      }
      clipHistogram(hist, clim);
      const base = (by * nhx + bx) * NBINS;
      let cumulative = 0;
      for (let i = 0; i < NBINS; i++) {
        cumulative += hist[i];
        maps[base + i] = Math.floor(Math.min(cumulative * scale, NR_OF_GRAY - 1));
      }
    }
  }

  // bilinear interpolation between the mappings of the four nearest regions
  const out = new Float32Array(size);
  let outMin = Infinity;
  let outMax = -Infinity;
  const clampY = (i) => Math.min(nhy - 1, Math.max(0, i));
  const clampX = (i) => Math.min(nhx - 1, Math.max(0, i));
  for (let y = 0; y < h; y++) {
    const py = y + padTop;
    const blockY = Math.floor(py / kh);
    const fy = (py - blockY * kh) / kh;
    const m0 = clampY(blockY - 1) * nhx;
    const m1 = clampY(blockY) * nhx;
    for (let x = 0; x < w; x++) {
      const px = x + padLeft;
      const blockX = Math.floor(px / kw);
      const fx = (px - blockX * kw) / kw;
      const c0 = clampX(blockX - 1);
      const c1 = clampX(blockX);
      const bin = bins[py * pw + px];
      // accumulated in single precision, like the float32 buffer in skimage
      let v = Math.fround(maps[(m0 + c0) * NBINS + bin] * ((1 - fy) * (1 - fx)));
      v = Math.fround(v + Math.fround(maps[(m0 + c1) * NBINS + bin] * ((1 - fy) * fx)));
      v = Math.fround(v + Math.fround(maps[(m1 + c0) * NBINS + bin] * (fy * (1 - fx))));
      v = Math.fround(v + Math.fround(maps[(m1 + c1) * NBINS + bin] * (fy * fx)));
      const level = Math.floor(v);
      out[y * w + x] = level;
      if (level < outMin) outMin = level;
      if (level > outMax) outMax = level;
    }
  }
  const outRange = outMax > outMin ? outMax - outMin : 1;
  for (let i = 0; i < size; i++) out[i] = (out[i] - outMin) / outRange;
  return out;
}
