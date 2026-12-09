// SPDX-License-Identifier: AGPL-3.0-only
// PrusaSlicer ColorMix helpers: which filament prints which layer, and what
// the blend looks like from a distance.

// ---------------------------------------------------------------------------
// Layer cycle
//
// Port of quantise_component_counts() and build_canonical_cycle() from
// PrusaSlicer 2.9.6 (src/libslic3r/Feature/FullSpectrum/VirtualExtruder.cpp).
// A virtual extruder repeats this cycle over the layers: layer i is printed
// with cycle[i % cycle.length].
// ---------------------------------------------------------------------------

const BLEND_WEIGHT_RESOLUTION = 64;
const BLEND_QUANTISE_MAX_ERROR = 0.03;

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** std::round: halves away from zero (inputs here are never negative). */
const roundHalfUp = (x) => Math.floor(x + 0.5);

/** Shortest integer layer counts approximating the ratios within 3 %. */
export function quantiseCounts(ratios) {
  const total = ratios.reduce((sum, r) => sum + r, 0);
  let counts = [];
  for (let cycle = 2; cycle <= BLEND_WEIGHT_RESOLUTION; cycle++) {
    counts = ratios.map((r) => Math.max(1, roundHalfUp((r / total) * cycle)));
    const sum = counts.reduce((a, b) => a + b, 0);
    let maxError = 0;
    ratios.forEach((r, i) => {
      maxError = Math.max(maxError, Math.abs(r / total - counts[i] / sum));
    });
    if (maxError <= BLEND_QUANTISE_MAX_ERROR) break;
  }
  const divisor = counts.reduce(gcd);
  return divisor > 1 ? counts.map((c) => c / divisor) : counts;
}

/**
 * Evenly interleaved repeating cycle of component indices (0-based), e.g.
 * ratios [0.65, 0.35] -> [0, 1, 0].
 */
export function buildCycle(ratios) {
  const active = ratios.map((ratio, index) => ({ ratio, index })).filter((c) => c.ratio > 0);
  if (!active.length) return [];
  if (active.length === 1) return [active[0].index];
  const counts = quantiseCounts(active.map((c) => c.ratio));
  const length = counts.reduce((a, b) => a + b, 0);
  const emitted = counts.map(() => 0);
  const cycle = [];
  for (let slot = 0; slot < length; slot++) {
    let best = 0;
    let bestDeficit = -Infinity;
    counts.forEach((count, i) => {
      const deficit = ((slot + 1) * count) / length - emitted[i];
      if (deficit > bestDeficit) {
        bestDeficit = deficit;
        best = i;
      }
    });
    emitted[best]++;
    cycle.push(active[best].index);
  }
  return cycle;
}

/**
 * Index of the layer whose top face is visible at a surface height.
 * A slicer samples the model at mid-layer height, so layer k (0-based, printed
 * from k*h to (k+1)*h) exists wherever the surface is above (k + 0.5) * h.
 */
export function visibleLayer(zMm, layerHeightMm) {
  return Math.max(0, Math.floor(zMm / layerHeightMm + 0.5) - 1);
}

// ---------------------------------------------------------------------------
// Blend colour
//
// Port of `mixFilaments` from prusa-fdm-mixer (calibration v7), which predicts
// the visible colour of filaments interleaved at the layer level.
// https://github.com/prusa-research/prusa-fdm-mixer
//
// MIT License. Copyright (c) 2026 Ondrej Bartas (Prusa Research s.r.o.) and
// contributors. Permission is hereby granted, free of charge, to any person
// obtaining a copy of this software and associated documentation files (the
// "Software"), to deal in the Software without restriction, including without
// limitation the rights to use, copy, modify, merge, publish, distribute,
// sublicense, and/or sell copies of the Software, and to permit persons to
// whom the Software is furnished to do so, subject to the following
// conditions: The above copyright notice and this permission notice shall be
// included in all copies or substantial portions of the Software.
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.
// ---------------------------------------------------------------------------

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return {
    r: parseInt(h.substring(0, 2), 16),
    g: parseInt(h.substring(2, 4), 16),
    b: parseInt(h.substring(4, 6), 16),
  };
}

export function rgbToHex({ r, g, b }) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

export function srgbToLinear(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

export function linearToSrgb(c) {
  const x = Math.max(0, Math.min(1, c));
  return (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055) * 255;
}

function hexToLab(hex) {
  const rgb = hexToRgb(hex);
  const r = srgbToLinear(rgb.r);
  const g = srgbToLinear(rgb.g);
  const b = srgbToLinear(rgb.b);
  const x = r * 0.4124564 + g * 0.3575761 + b * 0.1804375;
  const y = r * 0.2126729 + g * 0.7151522 + b * 0.072175;
  const z = r * 0.0193339 + g * 0.119192 + b * 0.9503041;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x / 0.95047);
  const fy = f(y);
  const fz = f(z / 1.08883);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

function labToHex(lab) {
  const fy = (lab.L + 16) / 116;
  const fx = lab.a / 500 + fy;
  const fz = fy - lab.b / 200;
  const finv = (t) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  const x = 0.95047 * finv(fx);
  const y = finv(fy);
  const z = 1.08883 * finv(fz);
  return rgbToHex({
    r: linearToSrgb(x * 3.2404542 + y * -1.5371385 + z * -0.4985314),
    g: linearToSrgb(x * -0.969266 + y * 1.8760108 + z * 0.041556),
    b: linearToSrgb(x * 0.0556434 + y * -0.2040259 + z * 1.0572252),
  });
}

/**
 * Predicted colour of a layer-interleaved filament mix.
 * @param {{hex: string, ratio: number}[]} parts
 * @returns {string} sRGB hex
 */
export function mixFilaments(parts) {
  const total = parts.reduce((sum, part) => sum + part.ratio, 0);
  if (!parts.length || !(total > 0)) throw new Error('mixFilaments: ratios must sum to a positive value');
  const normalized = parts.map((part) => ({ hex: part.hex, ratio: part.ratio / total }));
  const pure = normalized.find((part) => part.ratio >= 0.9999);
  if (pure) return rgbToHex(hexToRgb(pure.hex));

  // 1. Yule-Nielsen base (n = 3) in linear-light RGB
  const n = 3;
  let r = 0;
  let g = 0;
  let b = 0;
  for (const part of normalized) {
    const rgb = hexToRgb(part.hex);
    r += srgbToLinear(rgb.r) ** (1 / n) * part.ratio;
    g += srgbToLinear(rgb.g) ** (1 / n) * part.ratio;
    b += srgbToLinear(rgb.b) ** (1 / n) * part.ratio;
  }
  const baseHex = rgbToHex({
    r: linearToSrgb(Math.max(0, r) ** n),
    g: linearToSrgb(Math.max(0, g) ** n),
    b: linearToSrgb(Math.max(0, b) ** n),
  });
  const base = hexToLab(baseHex);

  // 2. empirical corrections, strongest for even mixes and zero for pure colours
  const lightness = normalized.map((part) => hexToLab(part.hex).L);
  const lGap = Math.max(...lightness) - Math.min(...lightness);
  const count = normalized.length;
  const product = normalized.reduce((p, part) => p * part.ratio, 1);
  const weight = Math.max(0, Math.min(1, count ** count * product)) * 1.375;
  let dL = -0.0477 * lGap - 2.112;
  if (lGap > 15) dL += -0.06 * (lGap - 15);
  const L = base.L + dL * weight;
  let a = base.a;
  let bb = base.b;
  const baseChroma = Math.hypot(a, bb);
  if (baseChroma >= 0.01) {
    const scale = Math.max(0, baseChroma + (0.278 * L - 15.58) * weight) / baseChroma;
    a *= scale;
    bb *= scale;
  }
  const chroma = Math.hypot(a, bb);
  if (chroma >= 1) {
    const hue = ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360;
    const distance = Math.abs(hue - 210);
    if (distance < 30) {
      const rotated = (((hue + 10.38 * (1 - distance / 30) * weight) % 360) * Math.PI) / 180;
      a = chroma * Math.cos(rotated);
      bb = chroma * Math.sin(rotated);
    }
  }
  return labToHex({ L, a, b: bb });
}
