// Thresholding methods, numerically following skimage.filters.

import { gaussianBlur, mirrorIndex, quantiles, reflectIndex } from './filters.js';

/** Otsu threshold over a 256-bin histogram (skimage.filters.threshold_otsu). */
export function otsuThreshold(g) {
  const nbins = 256;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < g.length; i++) {
    if (g[i] < min) min = g[i];
    if (g[i] > max) max = g[i];
  }
  if (!(max > min)) return min;
  const counts = new Float64Array(nbins);
  const scale = nbins / (max - min);
  for (let i = 0; i < g.length; i++) {
    counts[Math.min(nbins - 1, Math.floor((g[i] - min) * scale))]++;
  }
  const centers = new Float64Array(nbins);
  for (let i = 0; i < nbins; i++) centers[i] = min + ((i + 0.5) * (max - min)) / nbins;

  const weight1 = new Float64Array(nbins);
  const mean1 = new Float64Array(nbins);
  let w = 0;
  let s = 0;
  for (let i = 0; i < nbins; i++) {
    w += counts[i];
    s += counts[i] * centers[i];
    weight1[i] = w;
    mean1[i] = s / w;
  }
  const weight2 = new Float64Array(nbins);
  const mean2 = new Float64Array(nbins);
  w = 0;
  s = 0;
  for (let i = nbins - 1; i >= 0; i--) {
    w += counts[i];
    s += counts[i] * centers[i];
    weight2[i] = w;
    mean2[i] = s / w;
  }
  let best = -Infinity;
  let bestIndex = 0;
  for (let i = 0; i < nbins - 1; i++) {
    const d = mean1[i] - mean2[i + 1];
    const variance = weight1[i] * weight2[i + 1] * d * d;
    if (variance > best) {
      best = variance;
      bestIndex = i;
    }
  }
  return centers[bestIndex];
}

export function quantileThreshold(g, fill) {
  return quantiles(g, [fill])[0];
}

/** Per-pixel Gaussian-weighted local mean minus `offset` (threshold_local). */
export function localThreshold(g, w, h, block, offset) {
  const sigma = (block - 1) / 6;
  const t = gaussianBlur(g, w, h, sigma, sigma, reflectIndex);
  if (offset) for (let i = 0; i < t.length; i++) t[i] -= offset;
  return t;
}

/** Mean of a centred window x window box with mirrored borders. */
function boxMean(src, w, h, window) {
  const half = window >> 1;
  const tmp = new Float64Array(w * h);
  const prefix = new Float64Array(Math.max(w, h) + window + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    prefix[0] = 0;
    for (let k = 0; k < w + window - 1; k++) {
      prefix[k + 1] = prefix[k] + src[row + mirrorIndex(k - half, w)];
    }
    for (let x = 0; x < w; x++) tmp[row + x] = prefix[x + window] - prefix[x];
  }
  const out = new Float64Array(w * h);
  const norm = 1 / (window * window);
  for (let x = 0; x < w; x++) {
    prefix[0] = 0;
    for (let k = 0; k < h + window - 1; k++) {
      prefix[k + 1] = prefix[k] + tmp[mirrorIndex(k - half, h) * w + x];
    }
    for (let y = 0; y < h; y++) out[y * w + x] = (prefix[y + window] - prefix[y]) * norm;
  }
  return out;
}

/** Sauvola threshold with k = 0.2 and r = 1 (the skimage defaults for float images). */
export function sauvolaThreshold(g, w, h, window, k = 0.2) {
  const squares = new Float64Array(g.length);
  for (let i = 0; i < g.length; i++) squares[i] = g[i] * g[i];
  const mean = boxMean(g, w, h, window);
  const meanSq = boxMean(squares, w, h, window);
  const t = new Float32Array(g.length);
  for (let i = 0; i < g.length; i++) {
    const std = Math.sqrt(Math.max(meanSq[i] - mean[i] * mean[i], 0));
    t[i] = mean[i] * (1 + k * (std - 1));
  }
  return t;
}

/** Odd window size used by `local` / `sauvola` when none is given. */
export function autoBlock(w, h) {
  return Math.max(15, Math.floor(Math.min(w, h) / 8) | 1);
}
