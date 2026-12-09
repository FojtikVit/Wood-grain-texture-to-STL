// Staged, cached photo -> mask -> relief pipeline.
//
// Every stage is keyed by the parameters it depends on, so dragging e.g. the
// slope slider only recomputes the relief, not the mask. Runs inside the
// worker, but has no worker-specific code so it can be tested under Node.

import {
  EXTRACT_DEFAULTS,
  cleanup,
  denoise,
  enhance,
  flatten,
  maskFromImage,
  threshold,
} from './core/extract.js';
import { resizeBilinear, rgbaToGray } from './core/filters.js';
import { buildSlabMesh, encodeBinaryStl } from './core/mesh.js';
import { RELIEF_DEFAULTS, reliefFromDistance, signedDistance } from './core/relief.js';
import { build3mf } from './core/threemf.js';

export class Pipeline {
  constructor() {
    this.source = null;
    this.sourceId = 0;
    this.cache = new Map();
    this.relief = null;
    this.reliefParams = null;
  }

  /** @param {Uint8ClampedArray|Uint8Array} rgba */
  setSource(rgba, w, h) {
    this.source = { gray: rgbaToGray(rgba, w, h), w, h };
    this.sourceId++;
    this.cache.clear();
    this.relief = null;
  }

  /** Cached stage; `compute` receives a log array whose lines are replayed on cache hits. */
  stage(name, key, log, compute) {
    let hit = this.cache.get(name);
    if (!hit || hit.key !== key) {
      const lines = [];
      hit = { key, value: compute(lines), lines };
      this.cache.set(name, hit);
    }
    log.push(...hit.lines);
    return hit.value;
  }

  /**
   * @param {object} params `extract` and `relief` parameter objects plus `workSize`
   * @param {(mask: object) => void} [onMask] called as soon as the mask is ready
   */
  run(params, onMask) {
    if (!this.source) throw new Error('No image loaded.');
    const e = { ...EXTRACT_DEFAULTS, ...params.extract };
    const r = { ...RELIEF_DEFAULTS, ...params.relief };
    const log = [];
    let key = `${this.sourceId}|${params.workSize}`;

    const img = this.stage('resize', key, log, () => {
      const { gray, w, h } = this.source;
      const longest = Math.max(w, h);
      if (!params.workSize || longest <= params.workSize) return { gray, w, h };
      const scale = params.workSize / longest;
      const nw = Math.max(1, Math.round(w * scale));
      const nh = Math.max(1, Math.round(h * scale));
      return { gray: resizeBilinear(gray, w, h, nw, nh), w: nw, h: nh };
    });
    const { w, h } = img;
    if (w < 2 || h < 2) throw new Error('The image is too small.');

    let pre;
    let thresholded;
    if (e.method === 'mask') {
      pre = img.gray;
      key += '|mask';
      thresholded = this.stage('threshold', key, log, (lines) => {
        lines.push('used the image as a ready-made mask (dark = grain)');
        return { mask: maskFromImage(img.gray), method: 'mask' };
      });
    } else {
      key += `|f${e.flattenSigma}`;
      const flat = this.stage('flatten', key, log, (lines) => flatten(img.gray, w, h, e, lines));
      key += `|c${e.clahe ? e.claheClip : 'off'}`;
      const enhanced = this.stage('enhance', key, log, (lines) => enhance(flat, w, h, e, lines));
      key += `|b${e.blur}`;
      pre = this.stage('denoise', key, log, () => denoise(enhanced, w, h, e));
      key += `|t${e.method},${e.fill},${e.minFill},${e.maxFill},${e.localBlock},${e.localOffset}`;
      thresholded = this.stage('threshold', key, log, (lines) => threshold(pre, w, h, e, lines));
    }

    key += `|k${e.minArea},${e.minRadius},${e.cleanRadius},${e.invert}`;
    const cleaned = this.stage('cleanup', key, log, (lines) => {
      const mask = cleanup(thresholded.mask, w, h, e, lines);
      let ink = 0;
      for (let i = 0; i < mask.length; i++) ink += mask[i];
      lines.push(`final ink fraction = ${(ink / mask.length).toFixed(3)}`);
      return { mask, fill: ink / mask.length };
    });
    const maskResult = {
      w,
      h,
      mask: cleaned.mask,
      pre,
      method: thresholded.method,
      requestedMethod: e.method,
      fill: cleaned.fill,
      log,
    };
    onMask?.(maskResult);

    const distance = this.stage('distance', key, [], () => signedDistance(cleaned.mask, w, h));
    key += `|r${r.widthMm},${r.baseMm},${r.slope},${r.amplitudeMm},${r.invert},${r.meshSize}`;
    const relief = this.stage('relief', key, [], () => reliefFromDistance(distance, w, h, r));
    this.relief = relief;
    this.reliefParams = r;
    return {
      mask: maskResult,
      relief: { ...relief, widthMm: r.widthMm, depthMm: (r.widthMm * (relief.ny - 1)) / (relief.nx - 1) },
    };
  }

  mesh() {
    if (!this.relief) throw new Error('Nothing to export yet.');
    const { z, nx, ny } = this.relief;
    return buildSlabMesh(z, nx, ny, this.reliefParams.widthMm);
  }

  /** @returns {Uint8Array} */
  exportStl(name) {
    return encodeBinaryStl(this.mesh(), name);
  }

  /** @returns {Uint8Array} */
  export3mf(options) {
    return build3mf(this.mesh(), options);
  }
}
