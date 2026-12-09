// Step 3: surface heights (mm) -> watertight slab mesh.
//
// The model is a rectangular block: flat bottom at z = 0, four vertical walls
// and the relief on top. Rows are flipped so +y points "up" in the source
// image, i.e. the texture is not mirrored when viewed from +z.

/**
 * @param {Float32Array} z heights, row-major, row 0 = image top
 * @returns {{positions: Float32Array, indices: Uint32Array, size: [number, number, number]}}
 *   Indexed triangles with outward (counter-clockwise) winding.
 */
export function buildSlabMesh(z, nx, ny, widthMm) {
  if (nx < 2 || ny < 2) throw new Error('The height grid needs at least 2 x 2 points.');
  const depthMm = (widthMm * (ny - 1)) / (nx - 1);
  const perimeter = 2 * (nx + ny) - 4;
  const topCount = nx * ny;
  const positions = new Float32Array((topCount + perimeter + 1) * 3);
  let maxZ = 0;

  // top surface; mesh row j is image row ny - 1 - j
  for (let j = 0; j < ny; j++) {
    const y = (depthMm * j) / (ny - 1);
    const src = (ny - 1 - j) * nx;
    for (let i = 0; i < nx; i++) {
      const o = (j * nx + i) * 3;
      const height = z[src + i];
      positions[o] = (widthMm * i) / (nx - 1);
      positions[o + 1] = y;
      positions[o + 2] = height;
      if (height > maxZ) maxZ = height;
    }
  }

  // bottom ring, counter-clockwise seen from +z, starting at (0, 0)
  const ringTop = new Uint32Array(perimeter); // top vertex above each ring vertex
  let r = 0;
  for (let i = 0; i < nx; i++) ringTop[r++] = i;
  for (let j = 1; j < ny; j++) ringTop[r++] = j * nx + nx - 1;
  for (let i = nx - 2; i >= 0; i--) ringTop[r++] = (ny - 1) * nx + i;
  for (let j = ny - 2; j >= 1; j--) ringTop[r++] = j * nx;
  for (let k = 0; k < perimeter; k++) {
    const o = (topCount + k) * 3;
    positions[o] = positions[ringTop[k] * 3];
    positions[o + 1] = positions[ringTop[k] * 3 + 1];
    positions[o + 2] = 0;
  }
  const centre = topCount + perimeter;
  positions[centre * 3] = widthMm / 2;
  positions[centre * 3 + 1] = depthMm / 2;
  positions[centre * 3 + 2] = 0;

  const triangles = 2 * (nx - 1) * (ny - 1) + 3 * perimeter;
  const indices = new Uint32Array(triangles * 3);
  let t = 0;
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx + 1;
      const d = a + nx;
      indices[t++] = a;
      indices[t++] = b;
      indices[t++] = c;
      indices[t++] = a;
      indices[t++] = c;
      indices[t++] = d;
    }
  }
  for (let k = 0; k < perimeter; k++) {
    const next = (k + 1) % perimeter;
    const b0 = topCount + k;
    const b1 = topCount + next;
    // wall quad between two neighbouring ring vertices
    indices[t++] = b0;
    indices[t++] = b1;
    indices[t++] = ringTop[next];
    indices[t++] = b0;
    indices[t++] = ringTop[next];
    indices[t++] = ringTop[k];
    // bottom fan from the centre (no T-junctions), facing -z
    indices[t++] = centre;
    indices[t++] = b1;
    indices[t++] = b0;
  }
  return { positions, indices, size: [widthMm, depthMm, maxZ] };
}

export function triangleCount(nx, ny) {
  return 2 * (nx - 1) * (ny - 1) + 3 * (2 * (nx + ny) - 4);
}

export function stlByteLength(nx, ny) {
  return 84 + 50 * triangleCount(nx, ny);
}

/** Binary STL (little endian) with per-facet normals. */
export function encodeBinaryStl(mesh, name = 'woodtex') {
  const { positions, indices } = mesh;
  const count = indices.length / 3;
  const buffer = new ArrayBuffer(84 + 50 * count);
  const view = new DataView(buffer);
  const header = new Uint8Array(buffer, 0, 80);
  for (let i = 0; i < Math.min(80, name.length); i++) {
    const code = name.charCodeAt(i);
    header[i] = code < 128 ? code : 63;
  }
  view.setUint32(80, count, true);
  let o = 84;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3;
    const b = indices[t + 1] * 3;
    const c = indices[t + 2] * 3;
    const ux = positions[b] - positions[a];
    const uy = positions[b + 1] - positions[a + 1];
    const uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a];
    const vy = positions[c + 1] - positions[a + 1];
    const vz = positions[c + 2] - positions[a + 2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz) || 1;
    nx /= length;
    ny /= length;
    nz /= length;
    view.setFloat32(o, nx, true);
    view.setFloat32(o + 4, ny, true);
    view.setFloat32(o + 8, nz, true);
    o += 12;
    for (const p of [a, b, c]) {
      view.setFloat32(o, positions[p], true);
      view.setFloat32(o + 4, positions[p + 1], true);
      view.setFloat32(o + 8, positions[p + 2], true);
      o += 12;
    }
    o += 2; // attribute byte count = 0
  }
  return new Uint8Array(buffer);
}
