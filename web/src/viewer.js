// three.js viewport for the relief slab. In "print" mode every fragment takes
// the colour of the filament that prints the layer visible at that height, so
// the picture shows what a ColorMix print of the model looks like.

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  Mesh,
  NearestFilter,
  PerspectiveCamera,
  RGBAFormat,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { hexToRgb } from './core/colormix.js';

const MAX_CYCLE = 64;
export const VIEW_MODES = Object.freeze({ print: 0, plain: 1, height: 2 });

const vertexShader = /* glsl */ `
varying vec3 vPosition;
varying vec3 vNormal;
void main() {
  vPosition = position;
  vNormal = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const fragmentShader = /* glsl */ `
uniform sampler2D uCycle;
uniform float uCycleLength;
uniform float uLayerHeight;
uniform vec3 uMean;
uniform vec3 uPlain;
uniform vec3 uLow;
uniform vec3 uHigh;
uniform vec2 uRange;
uniform int uMode;
varying vec3 vPosition;
varying vec3 vNormal;

vec3 layerColor(float layer) {
  // Not mod(): some GPUs divide inexactly, so mod(9.0, 3.0) can come out as
  // 3.0 instead of 0.0. Rounding the quotient from the middle of the step
  // keeps every whole layer number in the right slot.
  float n = max(layer, 0.0);
  float slot = clamp(n - uCycleLength * floor((n + 0.5) / uCycleLength), 0.0, uCycleLength - 1.0);
  return texture2D(uCycle, vec2((slot + 0.5) / ${MAX_CYCLE}.0, 0.5)).rgb;
}

void main() {
  vec3 normal = normalize(vNormal);
  vec3 shadingNormal = normal;
  vec3 base;
  if (uMode == 0) {
    // A slicer samples the model at mid-layer height: on the top surface the
    // visible layer changes half a layer below each multiple of the layer height.
    float top = step(0.3, normal.z);
    float s = vPosition.z / uLayerHeight - 0.5 * top;
    float layer = floor(s);
    float f = s - layer;
    float w = max(fwidth(s), 1e-5);
    base = mix(layerColor(layer - 1.0), layerColor(layer), clamp(f / w, 0.0, 1.0));
    float detail = 1.0 - smoothstep(0.5, 1.5, w);
    // each layer ends in a small step: a faint line where it begins
    base *= 1.0 - 0.16 * top * detail * (1.0 - smoothstep(0.0, 0.3, f));
    // bands thinner than a pixel blend into the mix colour
    base = mix(uMean, base, detail);
    // printed surfaces are terraces, flatter than the ideal geometry
    shadingNormal = normalize(mix(normal, vec3(0.0, 0.0, 1.0), 0.5 * top));
  } else if (uMode == 1) {
    base = uPlain;
  } else {
    float t = clamp((vPosition.z - uRange.x) / max(uRange.y - uRange.x, 1e-5), 0.0, 1.0);
    base = mix(uLow, uHigh, t);
  }
  vec3 light = normalize(vec3(-0.45, -0.55, 0.7));
  vec3 view = normalize(cameraPosition - vPosition);
  float diffuse = max(dot(shadingNormal, light), 0.0);
  float fill = max(dot(shadingNormal, normalize(vec3(0.6, 0.5, 0.4))), 0.0);
  float sky = 0.5 + 0.5 * shadingNormal.z;
  float specular = pow(max(dot(reflect(-light, shadingNormal), view), 0.0), 28.0);
  vec3 color = base * (0.32 + 0.2 * sky + 0.58 * diffuse + 0.14 * fill) + 0.05 * specular;
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}`;

/** Slab geometry centred on the origin; walls get their own flat normals. */
function buildGeometry({ z, nx, ny, widthMm, depthMm }) {
  const dx = widthMm / (nx - 1);
  const dy = depthMm / (ny - 1);
  const wallVertices = 4 * (nx + ny);
  const count = nx * ny + wallVertices + 4;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const indices = new Uint32Array(6 * (nx - 1) * (ny - 1) + 12 * (nx + ny - 2) + 6);
  const x0 = -widthMm / 2;
  const y0 = depthMm / 2; // image row 0 is the far edge (+y)

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const o = (j * nx + i) * 3;
      positions[o] = x0 + i * dx;
      positions[o + 1] = y0 - j * dy;
      positions[o + 2] = z[j * nx + i];
      const left = z[j * nx + Math.max(0, i - 1)];
      const right = z[j * nx + Math.min(nx - 1, i + 1)];
      const up = z[Math.max(0, j - 1) * nx + i];
      const down = z[Math.min(ny - 1, j + 1) * nx + i];
      const gx = (right - left) / ((Math.min(nx - 1, i + 1) - Math.max(0, i - 1)) * dx);
      const gy = (up - down) / ((Math.min(ny - 1, j + 1) - Math.max(0, j - 1)) * dy);
      const length = Math.hypot(gx, gy, 1);
      normals[o] = -gx / length;
      normals[o + 1] = -gy / length;
      normals[o + 2] = 1 / length;
    }
  }
  let t = 0;
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      indices[t++] = a;
      indices[t++] = a + nx;
      indices[t++] = a + nx + 1;
      indices[t++] = a;
      indices[t++] = a + nx + 1;
      indices[t++] = a + 1;
    }
  }

  let v = nx * ny;
  const wall = (n, topIndex, normal, flip) => {
    const start = v;
    for (let k = 0; k < n; k++) {
      const src = topIndex(k) * 3;
      for (let level = 0; level < 2; level++) {
        positions[v * 3] = positions[src];
        positions[v * 3 + 1] = positions[src + 1];
        positions[v * 3 + 2] = level === 0 ? positions[src + 2] : 0;
        normals.set(normal, v * 3);
        v++;
      }
    }
    for (let k = 0; k < n - 1; k++) {
      const a = start + 2 * k;
      const quad = flip ? [a, a + 1, a + 3, a, a + 3, a + 2] : [a, a + 3, a + 1, a, a + 2, a + 3];
      indices.set(quad, t);
      t += 6;
    }
  };
  wall(nx, (k) => (ny - 1) * nx + k, [0, -1, 0], true); // front
  wall(nx, (k) => k, [0, 1, 0], false); // back
  wall(ny, (k) => k * nx, [-1, 0, 0], true); // left
  wall(ny, (k) => k * nx + nx - 1, [1, 0, 0], false); // right

  const corners = [
    [x0, -y0],
    [-x0, -y0],
    [-x0, y0],
    [x0, y0],
  ];
  corners.forEach(([x, y], k) => {
    positions.set([x, y, 0], (v + k) * 3);
    normals.set([0, 0, -1], (v + k) * 3);
  });
  indices.set([v, v + 2, v + 1, v, v + 3, v + 2], t);

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

export class Viewer {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new Scene();
    this.camera = new PerspectiveCamera(32, 1, 0.5, 5000);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.addEventListener('change', () => this.requestRender());
    this.controls.addEventListener('start', () => {
      this.userMoved = true;
    });
    this.controls.zoomToCursor = true;
    this.userMoved = false;

    const cycleData = new Uint8Array(MAX_CYCLE * 4);
    this.cycleTexture = new DataTexture(cycleData, MAX_CYCLE, 1, RGBAFormat, UnsignedByteType);
    this.cycleTexture.magFilter = NearestFilter;
    this.cycleTexture.minFilter = NearestFilter;
    this.cycleTexture.colorSpace = SRGBColorSpace;
    this.material = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uCycle: { value: this.cycleTexture },
        uCycleLength: { value: 1 },
        uLayerHeight: { value: 0.2 },
        uMean: { value: new Color('#b08b5e') },
        uPlain: { value: new Color('#c9b79f') },
        uLow: { value: new Color('#2b1d14') },
        uHigh: { value: new Color('#f4e3c3') },
        uRange: { value: [0, 1] },
        uMode: { value: VIEW_MODES.print },
      },
    });
    this.mesh = null;
    this.size = new Vector3(100, 100, 4);
    this.view = 'iso';
    this.framed = false;
    this.pending = false;
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas.parentElement;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (!this.userMoved) this.setView(this.view);
    this.requestRender();
  }

  /** @param {{z: Float32Array, nx: number, ny: number, widthMm: number, depthMm: number, min: number, max: number}} relief */
  setRelief(relief) {
    const geometry = buildGeometry(relief);
    if (this.mesh) {
      this.mesh.geometry.dispose();
      this.mesh.geometry = geometry;
    } else {
      this.mesh = new Mesh(geometry, this.material);
      this.scene.add(this.mesh);
    }
    this.material.uniforms.uRange.value = [relief.min, relief.max];
    const size = new Vector3(relief.widthMm, relief.depthMm, relief.max);
    const changed = size.distanceTo(this.size) > 0.5;
    this.size.copy(size);
    if (!this.framed || (changed && !this.userMoved)) {
      this.setView(this.view);
      this.framed = true;
    } else {
      this.controls.target.z = relief.max / 2;
      this.controls.update();
    }
    this.requestRender();
  }

  /** @param {{mode: string, colors: string[], cycle: number[], layerHeight: number, mixColor: string}} appearance */
  setAppearance({ mode, colors, cycle, layerHeight, mixColor }) {
    const uniforms = this.material.uniforms;
    const data = this.cycleTexture.image.data;
    const length = Math.min(MAX_CYCLE, cycle.length);
    // the cycle is repeated over the whole texture so no texel is ever unset
    for (let i = 0; length && i < MAX_CYCLE; i++) {
      const { r, g, b } = hexToRgb(colors[cycle[i % length]]);
      data.set([r, g, b, 255], i * 4);
    }
    this.cycleTexture.needsUpdate = true;
    uniforms.uCycleLength.value = length;
    uniforms.uLayerHeight.value = layerHeight;
    uniforms.uMean.value.set(mixColor);
    uniforms.uMode.value = VIEW_MODES[mode] ?? VIEW_MODES.print;
    this.requestRender();
  }

  /** @param {'top'|'iso'} view */
  setView(view) {
    this.view = view;
    this.userMoved = false;
    const { x: w, y: d, z: h } = this.size;
    const target = new Vector3(0, 0, h / 2);
    const direction = (view === 'top' ? new Vector3(0, -1e-4, 1) : new Vector3(-0.34, -0.6, 0.72)).normalize();

    // smallest distance at which all eight corners of the slab are inside the frustum
    const forward = direction.clone().negate();
    const right = new Vector3().crossVectors(forward, this.camera.up).normalize();
    const up = new Vector3().crossVectors(right, forward);
    const tanV = Math.tan((this.camera.fov * Math.PI) / 360);
    const tanH = tanV * this.camera.aspect;
    const corner = new Vector3();
    let distance = 0;
    for (let k = 0; k < 8; k++) {
      corner.set(((k & 1) - 0.5) * w, (((k >> 1) & 1) - 0.5) * d, (((k >> 2) & 1) - 0.5) * h);
      const depth = corner.dot(direction);
      distance = Math.max(distance, Math.abs(corner.dot(right)) / tanH + depth, Math.abs(corner.dot(up)) / tanV + depth);
    }
    this.camera.position.copy(target).addScaledVector(direction, distance * 1.05);
    this.controls.target.copy(target);
    this.controls.update();
    this.requestRender();
  }

  requestRender() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      this.renderer.render(this.scene, this.camera);
    });
  }
}
