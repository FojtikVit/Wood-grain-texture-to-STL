// Binary morphology on Uint8Array masks (1 = ink / dark grain).

const INF = 1e20;

function edt1d(f, n, d, v, z) {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s;
    for (;;) {
      const p = v[k];
      s = (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p);
      if (s <= z[k] && k > 0) k--;
      else break;
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const p = v[k];
    d[q] = (q - p) * (q - p) + f[p];
  }
}

/**
 * Exact Euclidean distance (in pixels) from every non-zero pixel to the nearest
 * zero pixel; zero pixels get 0 (scipy.ndimage.distance_transform_edt).
 * Felzenszwalb & Huttenlocher's linear-time algorithm.
 */
export function distanceTransform(mask, w, h, invert = false) {
  const size = w * h;
  const sq = new Float64Array(size);
  const zero = invert ? 1 : 0;
  let anyZero = false;
  for (let i = 0; i < size; i++) {
    const isZero = (mask[i] ? 1 : 0) === zero;
    sq[i] = isZero ? 0 : INF;
    if (isZero) anyZero = true;
  }
  const out = new Float32Array(size);
  if (!anyZero) {
    out.fill(Math.hypot(w, h));
    return out;
  }
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = sq[y * w + x];
    edt1d(f, h, d, v, z);
    for (let y = 0; y < h; y++) sq[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) f[x] = sq[row + x];
    edt1d(f, w, d, v, z);
    for (let x = 0; x < w; x++) out[row + x] = Math.sqrt(d[x]);
  }
  return out;
}

/**
 * Connected-component labelling of pixels equal to `value`.
 * @returns {{labels: Int32Array, count: number}} labels are 1..count, 0 elsewhere
 */
export function label(mask, w, h, eightConnected = false, value = 1) {
  const size = w * h;
  const labels = new Int32Array(size);
  const stack = new Int32Array(size);
  let count = 0;
  for (let start = 0; start < size; start++) {
    if ((mask[start] ? 1 : 0) !== value || labels[start]) continue;
    count++;
    let top = 0;
    stack[top++] = start;
    labels[start] = count;
    while (top > 0) {
      const p = stack[--top];
      const x = p % w;
      const y = (p - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx === 0 && dy === 0) || (!eightConnected && dx !== 0 && dy !== 0)) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const q = ny * w + nx;
          if (labels[q] || (mask[q] ? 1 : 0) !== value) continue;
          labels[q] = count;
          stack[top++] = q;
        }
      }
    }
  }
  return { labels, count };
}

/**
 * Flip every 4-connected component of `value` pixels smaller than `minArea`.
 * @returns {number} number of pixels changed
 */
export function removeSmallComponents(mask, w, h, minArea, value) {
  const { labels, count } = label(mask, w, h, false, value);
  if (!count) return 0;
  const sizes = new Int32Array(count + 1);
  for (let i = 0; i < labels.length; i++) sizes[labels[i]]++;
  let changed = 0;
  const other = value ? 0 : 1;
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i];
    if (l && sizes[l] < minArea) {
      mask[i] = other;
      changed++;
    }
  }
  return changed;
}

/**
 * Flip the 8-connected components of `value` pixels that contain no disk of
 * radius `minRadius` (their largest inscribed radius is smaller), so long thin
 * lines go while thick regions keep their exact shape.
 * @returns {number} number of components removed
 */
export function removeThinComponents(mask, w, h, minRadius, value) {
  const { labels, count } = label(mask, w, h, true, value);
  if (!count) return 0;
  const dist = distanceTransform(mask, w, h, value === 0);
  const widest = new Float32Array(count + 1);
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i];
    if (l && dist[i] > widest[l]) widest[l] = dist[i];
  }
  let removed = 0;
  for (let l = 1; l <= count; l++) if (widest[l] < minRadius) removed++;
  if (!removed) return 0;
  const other = value ? 0 : 1;
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i];
    if (l && widest[l] < minRadius) mask[i] = other;
  }
  return removed;
}

// Erosion / dilation by a disk of the given radius, via distance transforms.
// Pixels outside the image are ignored, which equals skimage's mirrored border.
function erode(mask, w, h, radius) {
  const dist = distanceTransform(mask, w, h, false);
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < out.length; i++) out[i] = dist[i] > radius ? 1 : 0;
  return out;
}

function dilate(mask, w, h, radius) {
  const dist = distanceTransform(mask, w, h, true);
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < out.length; i++) out[i] = dist[i] <= radius ? 1 : 0;
  return out;
}

/** Binary opening followed by closing with a disk footprint. */
export function openClose(mask, w, h, radius) {
  let m = dilate(erode(mask, w, h, radius), w, h, radius);
  m = erode(dilate(m, w, h, radius), w, h, radius);
  return m;
}
