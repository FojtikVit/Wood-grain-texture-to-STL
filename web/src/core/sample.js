// Procedural wood-grain sample images, so the tool can be tried without a photo.
//
// A board is a plane cut through a log: the growth rings are the level sets of
// the distance to the (slightly wandering) pith axis. Tilting the plane against
// the axis gives the "cathedral" arches of flat-sawn boards; cutting far from
// the axis gives the straight grain of quarter-sawn ones.

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNoise(seed) {
  const size = 256;
  const rand = mulberry32(seed);
  const grid = new Float32Array(size * size);
  for (let i = 0; i < grid.length; i++) grid[i] = rand() * 2 - 1;
  const at = (x, y) => grid[((y & 255) << 8) | (x & 255)];
  const fade = (t) => t * t * (3 - 2 * t);
  const noise = (x, y) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const tx = fade(x - x0);
    const ty = fade(y - y0);
    const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
    const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
    return top + (bottom - top) * ty;
  };
  const fbm = (x, y, octaves = 4) => {
    let sum = 0;
    let amplitude = 0.5;
    for (let o = 0; o < octaves; o++) {
      sum += amplitude * noise(x, y);
      x = x * 2 + 17.3;
      y = y * 2 + 9.1;
      amplitude *= 0.5;
    }
    return sum;
  };
  return { noise, fbm };
}

export const SAMPLE_STYLES = Object.freeze(['cathedral', 'straight', 'wavy']);

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * @param {number} width
 * @param {number} height the grain runs along this axis
 * @param {{seed?: number, style?: string}} [options]
 * @returns {Uint8ClampedArray} RGBA pixels
 */
export function generateWood(width, height, { seed = 7, style = 'cathedral' } = {}) {
  const { noise, fbm } = makeNoise(seed);
  const rand = mulberry32(seed ^ 0x9e3779b9);
  const aspect = height / width;
  const side = rand() < 0.5 ? -1 : 1;
  const settings = {
    // flat-sawn: the cut grazes the pith, arches in the middle, straight grain at the edges
    cathedral: { centre: (rand() - 0.5) * 0.3, depth: 0.02 + 0.05 * rand(), tilt: 0.1 + 0.06 * rand(), rings: 15, warp: 0.9, wander: 0.12 },
    // quarter-sawn: the pith lies far off to one side, rings cross as near-parallel lines
    straight: { centre: side * (0.9 + 0.5 * rand()), depth: 0.05, tilt: 0.03, rings: 13, warp: 1.2, wander: 0.2 },
    // figured wood: strongly disturbed rings
    wavy: { centre: (rand() - 0.5) * 0.6, depth: 0.1 + 0.1 * rand(), tilt: 0.12, rings: 17, warp: 2.4, wander: 0.35 },
  }[style];
  if (!settings) throw new Error(`unknown sample style: ${style}`);
  const phase = rand() * 10;
  const light = [222, 184, 135];
  const dark = [120, 74, 38];
  const out = new Uint8ClampedArray(width * height * 4);

  for (let py = 0; py < height; py++) {
    const v = (py / height) * aspect; // along the grain, in board widths
    const axis = settings.centre + settings.wander * noise(v * 0.6 + phase, 3.7);
    const depth = settings.depth + settings.tilt * (v - aspect / 2) + 0.12 * noise(v * 0.9 + 40, phase);
    for (let px = 0; px < width; px++) {
      const u = px / width - 0.5;
      const dx = u - axis + 0.03 * settings.warp * fbm(u * 3 + phase, v * 1.2, 3);
      const dz = depth + 0.05 * settings.warp * fbm(u * 2.2 + 80, v * 0.8 + phase, 3);
      const radius = Math.hypot(dx, dz);
      const ring = radius * settings.rings + 0.35 * settings.warp * fbm(u * 5, v * 0.7 + phase, 4);
      const t = ring - Math.floor(ring);
      // earlywood slowly darkens into a narrow latewood band, then jumps back
      const late = smoothstep(0.35, 0.92, t) * (1 - smoothstep(0.96, 1, t));
      const fibre = noise(px * 0.9, v * 6 + phase) * 0.5 + noise(px * 0.23, v * 2.5) * 0.5;
      const tone = Math.min(1, Math.max(0, 0.84 * late + 0.07 * fibre + 0.06 * fbm(u * 1.5, v * 0.5, 2)));
      const o = (py * width + px) * 4;
      out[o] = light[0] + (dark[0] - light[0]) * tone;
      out[o + 1] = light[1] + (dark[1] - light[1]) * tone;
      out[o + 2] = light[2] + (dark[2] - light[2]) * tone;
      out[o + 3] = 255;
    }
  }
  return out;
}
