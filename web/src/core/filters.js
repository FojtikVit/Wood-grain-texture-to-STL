// Image filters on row-major Float32Array images. They follow the numerics of the
// scipy / scikit-image routines used by the Python `woodtex` package, so both
// implementations produce the same masks and reliefs.

/** scipy "reflect" boundary (d c b a | a b c d | d c b a). */
export function reflectIndex(i, n) {
  const period = 2 * n;
  i %= period;
  if (i < 0) i += period;
  return i < n ? i : period - 1 - i;
}

/** scipy "mirror" / numpy "reflect" boundary (d c b | a b c d | c b a). */
export function mirrorIndex(i, n) {
  if (n === 1) return 0;
  const period = 2 * n - 2;
  i %= period;
  if (i < 0) i += period;
  return i < n ? i : period - i;
}

function gaussianKernel(sigma, truncate = 4) {
  const radius = Math.floor(truncate * sigma + 0.5);
  const kernel = new Float64Array(radius + 1); // symmetric: kernel[d] for |offset| = d
  let sum = 0;
  for (let d = 0; d <= radius; d++) {
    kernel[d] = Math.exp((-0.5 * d * d) / (sigma * sigma));
    sum += d === 0 ? kernel[d] : 2 * kernel[d];
  }
  for (let d = 0; d <= radius; d++) kernel[d] /= sum;
  return kernel;
}

function convolveLine(line, n, kernel, out) {
  const radius = kernel.length - 1;
  for (let i = 0; i < n; i++) {
    const c = i + radius;
    let acc = kernel[0] * line[c];
    for (let d = 1; d <= radius; d++) acc += kernel[d] * (line[c - d] + line[c + d]);
    out[i] = acc;
  }
}

/**
 * Separable Gaussian blur like scipy.ndimage.gaussian_filter (truncate = 4).
 * `sigmaY`/`sigmaX` may differ; an axis with sigma <= 0 is left untouched.
 * `indexFn` selects the boundary rule (reflectIndex or mirrorIndex).
 */
export function gaussianBlur(src, w, h, sigmaY, sigmaX = sigmaY, indexFn = reflectIndex) {
  let cur = src;
  if (sigmaY > 1e-15) {
    const kernel = gaussianKernel(sigmaY);
    const radius = kernel.length - 1;
    const line = new Float64Array(h + 2 * radius);
    const res = new Float64Array(h);
    const idx = new Int32Array(h + 2 * radius);
    for (let k = 0; k < idx.length; k++) idx[k] = indexFn(k - radius, h) * w;
    const out = new Float32Array(w * h);
    for (let x = 0; x < w; x++) {
      for (let k = 0; k < idx.length; k++) line[k] = cur[idx[k] + x];
      convolveLine(line, h, kernel, res);
      for (let y = 0; y < h; y++) out[y * w + x] = res[y];
    }
    cur = out;
  }
  if (sigmaX > 1e-15) {
    const kernel = gaussianKernel(sigmaX);
    const radius = kernel.length - 1;
    const line = new Float64Array(w + 2 * radius);
    const res = new Float64Array(w);
    const idx = new Int32Array(w + 2 * radius);
    for (let k = 0; k < idx.length; k++) idx[k] = indexFn(k - radius, w);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let k = 0; k < idx.length; k++) line[k] = cur[row + idx[k]];
      convolveLine(line, w, kernel, res);
      out.set(res, row);
    }
    cur = out;
  }
  return cur === src ? Float32Array.from(src) : cur;
}

/** Linear-interpolated quantiles (numpy default method); `qs` in [0, 1]. */
export function quantiles(values, qs) {
  const sorted = Float32Array.from(values).sort();
  const n = sorted.length;
  return qs.map((q) => {
    const pos = (n - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.min(n - 1, lo + 1);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  });
}

/**
 * Resize like skimage.transform.resize(order=1, anti_aliasing=True): Gaussian
 * pre-filter with sigma = (factor - 1) / 2 when shrinking, then bilinear
 * sampling at pixel centres with mirrored borders.
 */
export function resizeBilinear(src, w, h, newW, newH) {
  if (newW === w && newH === h) return Float32Array.from(src);
  const fy = h / newH;
  const fx = w / newW;
  const sigmaY = Math.max(0, (fy - 1) / 2);
  const sigmaX = Math.max(0, (fx - 1) / 2);
  const img = sigmaY > 0 || sigmaX > 0 ? gaussianBlur(src, w, h, sigmaY, sigmaX, mirrorIndex) : src;

  const axis = (n, newN, f) => {
    const i0 = new Int32Array(newN);
    const i1 = new Int32Array(newN);
    const t = new Float64Array(newN);
    for (let o = 0; o < newN; o++) {
      let c = (o + 0.5) * f - 0.5;
      if (n === 1) c = 0;
      else if (c < 0) c = -c;
      else if (c > n - 1) c = 2 * (n - 1) - c;
      const lo = Math.min(n - 1, Math.max(0, Math.floor(c)));
      i0[o] = lo;
      i1[o] = Math.min(n - 1, lo + 1);
      t[o] = c - lo;
    }
    return { i0, i1, t };
  };
  const ax = axis(w, newW, fx);
  const ay = axis(h, newH, fy);
  const out = new Float32Array(newW * newH);
  for (let y = 0; y < newH; y++) {
    const r0 = ay.i0[y] * w;
    const r1 = ay.i1[y] * w;
    const ty = ay.t[y];
    for (let x = 0; x < newW; x++) {
      const a = ax.i0[x];
      const b = ax.i1[x];
      const tx = ax.t[x];
      const top = img[r0 + a] + (img[r0 + b] - img[r0 + a]) * tx;
      const bottom = img[r1 + a] + (img[r1 + b] - img[r1 + a]) * tx;
      out[y * newW + x] = top + (bottom - top) * ty;
    }
  }
  return out;
}

/** RGBA bytes -> luma in [0, 1] with the skimage.color.rgb2gray weights. */
export function rgbaToGray(rgba, w, h) {
  const out = new Float32Array(w * h);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = (0.2125 * rgba[p] + 0.7154 * rgba[p + 1] + 0.0721 * rgba[p + 2]) / 255;
  }
  return out;
}
