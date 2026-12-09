// Step 1: wood photo -> clean binary grain mask (1 = dark grain, "ink").
//
// Pipeline: illumination flattening -> optional CLAHE -> denoise -> threshold
// (with a fill-fraction safeguard) -> morphological cleanup. Same stages and
// defaults as `woodtex.extract` in the Python package.

import { equalizeAdapthist } from './clahe.js';
import { gaussianBlur, quantiles, reflectIndex } from './filters.js';
import { openClose, removeSmallComponents, removeThinComponents } from './morphology.js';
import {
  autoBlock,
  localThreshold,
  otsuThreshold,
  quantileThreshold,
  sauvolaThreshold,
} from './threshold.js';

export const EXTRACT_DEFAULTS = Object.freeze({
  method: 'otsu', // otsu | local | sauvola | quantile | mask
  fill: 0.5, // target dark fraction for 'quantile' and the fallback
  minFill: 0.15, // safeguard bounds on the dark fraction
  maxFill: 0.85,
  flattenSigma: null, // px; null -> 5 % of the shorter side; 0 disables
  clahe: true,
  claheClip: 0.01,
  blur: 1.0, // denoising Gaussian sigma in px
  localBlock: null, // window for 'local' / 'sauvola'; null -> auto
  localOffset: 0,
  minArea: null, // px; null -> max(16, 1e-4 * W * H)
  minRadius: 0, // px; drop components that are thinner than this everywhere
  cleanRadius: 0, // px; radius of a binary opening + closing
  invert: false,
});

function rescale01(g) {
  const [lo, hi] = quantiles(g, [0.005, 0.995]);
  const out = new Float32Array(g.length);
  if (!(hi > lo)) return out;
  const scale = 1 / (hi - lo);
  for (let i = 0; i < g.length; i++) out[i] = Math.min(1, Math.max(0, (g[i] - lo) * scale));
  return out;
}

/** Stage 1a: remove slow brightness changes and stretch to [0, 1]. */
export function flatten(gray, w, h, p, log = []) {
  const sigma = p.flattenSigma ?? 0.05 * Math.min(w, h);
  let g = gray;
  if (sigma > 0) {
    const background = gaussianBlur(gray, w, h, sigma, sigma, reflectIndex);
    g = new Float32Array(gray.length);
    for (let i = 0; i < g.length; i++) g[i] = gray[i] - background[i];
    log.push(`flattened illumination with sigma=${sigma.toFixed(1)}px`);
  }
  return rescale01(g);
}

/** Stage 1b: local contrast enhancement. */
export function enhance(flat, w, h, p, log = []) {
  if (!p.clahe) return flat;
  log.push(`applied CLAHE (clip=${p.claheClip})`);
  return equalizeAdapthist(flat, w, h, p.claheClip);
}

/** Stage 1c: denoise. */
export function denoise(g, w, h, p) {
  return p.blur > 0 ? gaussianBlur(g, w, h, p.blur, p.blur, reflectIndex) : g;
}

/** Full preprocessing: photo luma -> flattened, contrast-enhanced, denoised [0, 1] image. */
export function preprocess(gray, w, h, p, log = []) {
  return denoise(enhance(flatten(gray, w, h, p, log), w, h, p, log), w, h, p);
}

function thresholdWith(g, w, h, p, method, log) {
  const mask = new Uint8Array(g.length);
  if (method === 'otsu' || method === 'quantile') {
    const t = method === 'otsu' ? otsuThreshold(g) : quantileThreshold(g, p.fill);
    log.push(
      method === 'otsu'
        ? `otsu threshold = ${t.toFixed(3)}`
        : `quantile threshold (fill=${p.fill}) = ${t.toFixed(3)}`,
    );
    for (let i = 0; i < g.length; i++) mask[i] = g[i] < t ? 1 : 0;
    return mask;
  }
  let block = p.localBlock ?? autoBlock(w, h);
  if (block % 2 === 0) block += 1;
  let t;
  if (method === 'local') {
    t = localThreshold(g, w, h, block, p.localOffset);
    log.push(`local gaussian threshold, block=${block}, offset=${p.localOffset}`);
  } else if (method === 'sauvola') {
    t = sauvolaThreshold(g, w, h, block);
    log.push(`sauvola threshold, window=${block}`);
  } else {
    throw new Error(`unknown threshold method: ${method}`);
  }
  for (let i = 0; i < g.length; i++) mask[i] = g[i] < t[i] ? 1 : 0;
  return mask;
}

function fraction(mask) {
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i];
  return n / mask.length;
}

/** Stage 2: threshold with the fill-fraction safeguard. */
export function threshold(g, w, h, p, log = []) {
  let method = p.method;
  let mask = thresholdWith(g, w, h, p, method, log);
  const frac = fraction(mask);
  if (!(frac >= p.minFill && frac <= p.maxFill)) {
    log.push(
      `WARNING: ${method} gave dark fraction ${frac.toFixed(3)} outside ` +
        `[${p.minFill}, ${p.maxFill}]; falling back to quantile fill=${p.fill}`,
    );
    method = 'quantile';
    mask = thresholdWith(g, w, h, p, method, log);
  }
  return { mask, method };
}

/** Stage 3: remove specks, pinholes and thin features; optional polarity flip. */
export function cleanup(input, w, h, p, log = []) {
  let mask = Uint8Array.from(input);
  const minArea = p.minArea ?? Math.max(16, Math.floor(1e-4 * w * h));
  if (minArea > 0) {
    const changed =
      removeSmallComponents(mask, w, h, minArea, 1) + removeSmallComponents(mask, w, h, minArea, 0);
    log.push(`removed components/holes < ${minArea}px (${changed} pixels changed)`);
  }
  if (p.minRadius > 0) {
    const ink = removeThinComponents(mask, w, h, p.minRadius, 1);
    const background = removeThinComponents(mask, w, h, p.minRadius, 0);
    log.push(
      `removed components thinner than radius ${p.minRadius}px everywhere ` +
        `(${ink} ink, ${background} background)`,
    );
  }
  if (p.cleanRadius > 0) {
    mask = openClose(mask, w, h, p.cleanRadius);
    log.push(`binary opening+closing with radius ${p.cleanRadius}`);
  }
  if (p.invert) {
    for (let i = 0; i < mask.length; i++) mask[i] ^= 1;
    log.push('inverted polarity');
  }
  return mask;
}

/** An image that already is a black/white mask: dark pixels become ink. */
export function maskFromImage(gray) {
  const mask = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) mask[i] = gray[i] < 0.5 ? 1 : 0;
  return mask;
}

/**
 * Whole step 1 on a luma image in [0, 1].
 * @returns {{mask: Uint8Array, gray: Float32Array, method: string, fillFraction: number, log: string[]}}
 */
export function extractMask(gray, w, h, params = {}) {
  const p = { ...EXTRACT_DEFAULTS, ...params };
  const log = [];
  let g;
  let result;
  if (p.method === 'mask') {
    g = gray;
    result = { mask: maskFromImage(gray), method: 'mask' };
    log.push('used the image as a ready-made mask (dark = grain)');
  } else {
    g = preprocess(gray, w, h, p, log);
    result = threshold(g, w, h, p, log);
  }
  const mask = cleanup(result.mask, w, h, p, log);
  const fillFraction = fraction(mask);
  log.push(`final ink fraction = ${fillFraction.toFixed(3)}`);
  return { mask, gray: g, method: result.method, fillFraction, log };
}
