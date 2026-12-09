import './style.css';
import {
  DEFAULT_SETTINGS,
  FILAMENT_PRESETS,
  buildControls,
  sanitizeSettings,
  toPipelineParams,
  workingSize,
} from './controls.js';
import { buildCycle, mixFilaments } from './core/colormix.js';
import { stlByteLength, triangleCount } from './core/mesh.js';
import { renderHeightMap, renderPrintPreview } from './core/preview.js';
import { SAMPLE_STYLES, generateWood } from './core/sample.js';
import { SOURCE_NAME, canOpenPrusaSlicer, uploadToPrusa } from './prusa.js';

const STORAGE_KEY = 'wood-grain-studio.settings.v1';
const MAX_DECODE_SIDE = 3000;
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// state
// ---------------------------------------------------------------------------

const state = {
  settings: loadSettings(),
  source: null, // { canvas, name, generated }
  sample: { index: SAMPLE_STYLES.indexOf('wavy'), seed: 7 },
  mask: null, // latest mask message
  relief: null, // latest relief message
  maskView: 'mask',
  viewMode: 'print',
  busy: false,
  dirty: false,
  seq: 0,
  error: null,
};

function loadSettings() {
  try {
    return sanitizeSettings(JSON.parse(localStorage.getItem(STORAGE_KEY)));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
  } catch {
    // private browsing or a full quota: settings just do not persist
  }
}

// ---------------------------------------------------------------------------
// worker
// ---------------------------------------------------------------------------

const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const pendingExports = new Map();
let idleResolvers = [];

worker.onmessage = ({ data }) => {
  if (data.type === 'mask') {
    state.mask = data;
    drawMask();
    updateMaskInfo();
    updateControls();
  } else if (data.type === 'relief') {
    state.relief = data;
    state.error = null;
    viewer?.setRelief(data);
    updateModelInfo();
    finishRun();
  } else if (data.type === 'exported') {
    pendingExports.get(data.seq)?.resolve(data.bytes);
    pendingExports.delete(data.seq);
  } else if (data.type === 'error') {
    if (data.request === 'export') {
      pendingExports.get(data.seq)?.reject(new Error(data.message));
      pendingExports.delete(data.seq);
    } else {
      state.error = data.message;
      finishRun();
    }
  }
};
worker.onerror = (event) => {
  state.error = event.message || 'The processing worker failed to start.';
  finishRun();
};

function finishRun() {
  state.busy = false;
  if (state.dirty) {
    startRun();
    return;
  }
  updateStatus();
  const resolvers = idleResolvers;
  idleResolvers = [];
  resolvers.forEach((resolve) => resolve());
}

function startRun() {
  if (!state.source) return;
  state.dirty = false;
  state.busy = true;
  const { width, height } = state.source.canvas;
  const { w, h } = workingSize(width, height, state.settings.workSize);
  worker.postMessage({ type: 'run', seq: ++state.seq, params: toPipelineParams(state.settings, w, h) });
  updateStatus();
}

let runTimer = 0;
function scheduleRun() {
  state.dirty = true;
  clearTimeout(runTimer);
  runTimer = setTimeout(() => {
    if (!state.busy) startRun();
  }, 40);
  updateStatus();
}

/** Resolves once the model on screen matches the current settings. */
function whenIdle() {
  if (!state.busy && !state.dirty) return Promise.resolve();
  return new Promise((resolve) => idleResolvers.push(resolve));
}

// ---------------------------------------------------------------------------
// source image
// ---------------------------------------------------------------------------

function setSource(canvas, name, generated = false) {
  state.source = { canvas, name, generated };
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  worker.postMessage({ type: 'source', rgba: image.data.buffer, width: canvas.width, height: canvas.height }, [
    image.data.buffer,
  ]);
  state.mask = null;
  state.relief = null;
  $('source-name').textContent = name;
  $('source-info').textContent = `${canvas.width} × ${canvas.height} px${generated ? ' · procedural sample' : ''}`;
  const thumb = $('thumb');
  const tc = thumb.getContext('2d');
  const scale = Math.max(thumb.width / canvas.width, thumb.height / canvas.height);
  tc.clearRect(0, 0, thumb.width, thumb.height);
  tc.drawImage(
    canvas,
    (thumb.width - canvas.width * scale) / 2,
    (thumb.height - canvas.height * scale) / 2,
    canvas.width * scale,
    canvas.height * scale,
  );
  $('dropzone').classList.add('has-image');
  scheduleRun();
}

function rotated(canvas, quarterTurns) {
  const turns = ((quarterTurns % 4) + 4) % 4;
  if (!turns) return canvas;
  const out = document.createElement('canvas');
  const swap = turns % 2 === 1;
  out.width = swap ? canvas.height : canvas.width;
  out.height = swap ? canvas.width : canvas.height;
  const c = out.getContext('2d');
  c.translate(out.width / 2, out.height / 2);
  c.rotate((turns * Math.PI) / 2);
  c.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return out;
}

async function loadFile(file) {
  if (!file) return;
  try {
    if (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name)) {
      throw new Error('That file is not an image.');
    }
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      throw new Error('This image could not be read. Try a JPG or PNG.');
    }
    const scale = Math.min(1, MAX_DECODE_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    if (canvas.width < 16 || canvas.height < 16) throw new Error('The image is too small (at least 16 × 16 px).');
    state.error = null;
    setSource(canvas, file.name);
  } catch (error) {
    state.error = error.message;
    updateStatus();
  }
}

function loadSample(advance = true) {
  if (advance) {
    state.sample.index = (state.sample.index + 1) % SAMPLE_STYLES.length;
    state.sample.seed = 1 + Math.floor(Math.random() * 100000);
  }
  const style = SAMPLE_STYLES[state.sample.index];
  const width = 640;
  const height = 960;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const pixels = generateWood(width, height, { seed: state.sample.seed, style });
  canvas.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0);
  state.error = null;
  setSource(canvas, `sample-${style}`, true);
}

// ---------------------------------------------------------------------------
// previews
// ---------------------------------------------------------------------------

let viewer = null;

async function initViewer() {
  try {
    const { Viewer } = await import('./viewer.js');
    viewer = new Viewer($('viewer-canvas'));
    updateAppearance();
    if (state.relief) viewer.setRelief(state.relief);
  } catch (error) {
    console.error(error);
    $('viewer-canvas').hidden = true;
    const fallback = $('viewer-fallback');
    fallback.hidden = false;
    fallback.textContent = 'The 3D preview needs WebGL 2, which is not available here. Exports still work.';
  }
}

function mixState() {
  const s = state.settings;
  const colors = [s.colorA, s.colorB];
  const ratios = [s.mixA / 100, 1 - s.mixA / 100];
  const cycle = buildCycle(ratios);
  const mixColor = mixFilaments(colors.map((hex, i) => ({ hex, ratio: ratios[i] })));
  return { colors, ratios, cycle, mixColor };
}

function updateAppearance() {
  const { colors, cycle, mixColor } = mixState();
  viewer?.setAppearance({ mode: state.viewMode, colors, cycle, layerHeight: state.settings.layerHeight, mixColor });

  const counts = [0, 0];
  cycle.forEach((index) => counts[index]++);
  const info = $('cycle-info');
  info.replaceChildren();
  const strip = document.createElement('span');
  strip.className = 'cycle-strip';
  strip.setAttribute('role', 'img');
  strip.setAttribute('aria-label', `Layer cycle: ${cycle.map((i) => i + 1).join(', ')}`);
  for (const index of cycle.slice(0, 24)) {
    const cell = document.createElement('span');
    cell.style.background = colors[index];
    strip.append(cell);
  }
  const text = document.createElement('span');
  text.textContent =
    `Prints as a ${cycle.length}-layer cycle, ${counts[0]} : ${counts[1]} ` +
    `(${Math.round((counts[0] / cycle.length) * 100)} % filament 1).`;
  const swatch = document.createElement('span');
  swatch.className = 'mix-swatch';
  swatch.style.background = mixColor;
  swatch.title = `Blend seen from a distance: ${mixColor}`;
  info.append(strip, text, swatch);
}

const maskCanvas = $('mask-canvas');
let peekPhoto = false;

function drawMask() {
  const view = peekPhoto ? 'photo' : state.maskView;
  const context = maskCanvas.getContext('2d');
  if (!state.source) return;
  if (view === 'photo' || !state.mask) {
    const { width, height } = state.source.canvas;
    const { w, h } = state.mask ?? workingSize(width, height, state.settings.workSize);
    maskCanvas.width = w;
    maskCanvas.height = h;
    context.imageSmoothingQuality = 'high';
    context.drawImage(state.source.canvas, 0, 0, w, h);
    return;
  }
  const { w, h, mask, pre } = state.mask;
  maskCanvas.width = w;
  maskCanvas.height = h;
  const image = context.createImageData(w, h);
  const pixels = new Uint32Array(image.data.buffer);
  if (view === 'mask') {
    for (let i = 0; i < mask.length; i++) pixels[i] = mask[i] ? 0xff181818 : 0xfffafafa;
  } else {
    for (let i = 0; i < pre.length; i++) pixels[i] = 0xff000000 | (pre[i] << 16) | (pre[i] << 8) | pre[i];
  }
  context.putImageData(image, 0, 0);
}

function updateMaskInfo() {
  const m = state.mask;
  if (!m) return;
  const parts = [`${m.w} × ${m.h} px`, `${Math.round(m.fill * 100)} % dark`];
  if (m.method !== m.requestedMethod) parts.push('threshold fell back to a fixed dark share');
  $('mask-info').textContent = parts.join(' · ');
  $('mask-info').title = m.log.join('\n');
}

const formatBytes = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);

function updateModelInfo() {
  const r = state.relief;
  if (!r) return;
  const layers = Math.round(r.max / state.settings.layerHeight);
  $('model-info').textContent = [
    `${r.widthMm.toFixed(0)} × ${r.depthMm.toFixed(1)} × ${r.max.toFixed(2)} mm`,
    `${triangleCount(r.nx, r.ny).toLocaleString('en-US')} triangles`,
    `STL ${formatBytes(stlByteLength(r.nx, r.ny))}`,
    `${layers} layers`,
  ].join(' · ');
}

function updateStatus() {
  const status = $('status');
  const ready = Boolean(state.relief) && !state.busy && !state.dirty && !state.error;
  status.classList.toggle('error', Boolean(state.error));
  status.classList.toggle('busy', state.busy || state.dirty);
  if (state.error) status.textContent = state.error;
  else if (!state.source) status.textContent = 'Choose a photo to begin.';
  else if (state.busy || state.dirty) status.textContent = state.mask ? 'Updating…' : 'Processing photo…';
  else status.textContent = exportNote ?? 'Ready · processed on your device';
  for (const button of document.querySelectorAll('[data-export]')) button.disabled = !ready || exporting;
  $('more-button').disabled = !ready || exporting;
}

// ---------------------------------------------------------------------------
// controls
// ---------------------------------------------------------------------------

const controls = buildControls(
  {
    photo: $('controls-photo'),
    mask: $('controls-mask'),
    'mask-advanced': $('controls-mask-advanced'),
    relief: $('controls-relief'),
    mix: $('controls-mix'),
  },
  state.settings,
  onSettingChange,
);

const MIX_KEYS = new Set(['preset', 'colorA', 'colorB', 'mixA', 'layerHeight']);

function updateControls() {
  const pitchMm = state.mask ? state.settings.widthMm / (state.mask.w - 1) : null;
  controls.sync(state.settings, { pitchMm });
}

function onSettingChange(key, value) {
  const s = state.settings;
  s[key] = value;
  if (key === 'preset') {
    const preset = FILAMENT_PRESETS.find((p) => p.id === value);
    if (preset) [s.colorA, s.colorB] = preset.colors;
  } else if (key === 'colorA' || key === 'colorB') {
    s.preset = 'custom';
  }
  saveSettings();
  updateControls();
  exportNote = null;
  if (MIX_KEYS.has(key)) {
    updateAppearance();
    updateModelInfo();
    updateStatus();
  } else {
    if (key === 'workSize') drawMask();
    scheduleRun();
  }
}

// ---------------------------------------------------------------------------
// export
// ---------------------------------------------------------------------------

let exporting = false;
let exportNote = null;

function baseName() {
  const name = state.source?.name ?? 'wood';
  return (name.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '') || 'wood').slice(0, 60);
}

function download(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function canvasFromPixels({ data, width, height }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
  return canvas;
}

const toPngBlob = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));

function printPreviewCanvas(maxSize) {
  const r = state.relief;
  const { colors, cycle } = mixState();
  return canvasFromPixels(
    renderPrintPreview(r.z, r.nx, r.ny, {
      layerHeight: state.settings.layerHeight,
      cycle,
      colors,
      pitchMm: r.widthMm / (r.nx - 1),
      maxSize,
    }),
  );
}

function requestExport(message, transfer = []) {
  return new Promise((resolve, reject) => {
    const seq = ++state.seq;
    pendingExports.set(seq, { resolve, reject });
    worker.postMessage({ type: 'export', seq, ...message }, transfer);
  });
}

async function build3mfBlob({ withMix = true } = {}) {
  const { colors, ratios } = mixState();
  let thumbnail;
  try {
    const png = await toPngBlob(printPreviewCanvas(256));
    thumbnail = new Uint8Array(await png.arrayBuffer());
  } catch {
    thumbnail = undefined; // the thumbnail is optional
  }
  const bytes = await requestExport(
    { format: '3mf', name: baseName(), mix: withMix ? { colors, ratios } : undefined, thumbnail },
    thumbnail ? [thumbnail.buffer] : [],
  );
  return new Blob([bytes], { type: 'model/3mf' });
}

async function runExport(kind) {
  if (exporting || !state.source) return;
  exporting = true;
  exportNote = 'Preparing export…';
  updateStatus();
  try {
    await whenIdle();
    if (state.error || !state.relief) return;
    const base = baseName();
    if (kind === 'stl') {
      const bytes = await requestExport({ format: 'stl', name: `${base} wood grain` });
      download(new Blob([bytes], { type: 'model/stl' }), `${base}_woodgrain.stl`);
      exportNote = `Saved ${base}_woodgrain.stl. Assign a ColorMix filament to it in the slicer.`;
    } else if (kind === '3mf' || kind === '3mf-plain') {
      const withMix = kind === '3mf';
      const blob = await build3mfBlob({ withMix });
      const fileName = `${base}_woodgrain${withMix ? '_colormix' : ''}.3mf`;
      download(blob, fileName);
      exportNote = `Saved ${fileName} (${formatBytes(blob.size)}).`;
    } else if (kind === 'mask-png') {
      const { w, h, mask } = state.mask;
      const data = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < mask.length; i++) data.set(mask[i] ? [0, 0, 0, 255] : [255, 255, 255, 255], i * 4);
      download(await toPngBlob(canvasFromPixels({ data, width: w, height: h })), `${base}_mask.png`);
      exportNote = `Saved ${base}_mask.png.`;
    } else if (kind === 'height-png') {
      const r = state.relief;
      download(await toPngBlob(canvasFromPixels(renderHeightMap(r.z, r.nx, r.ny))), `${base}_height.png`);
      exportNote = `Saved ${base}_height.png.`;
    } else if (kind === 'preview-png') {
      download(await toPngBlob(printPreviewCanvas(2000)), `${base}_preview.png`);
      exportNote = `Saved ${base}_preview.png.`;
    } else if (kind === 'easyprint' || kind === 'prusaslicer') {
      exportNote = null;
      await sendToPrusa(kind);
    }
  } catch (error) {
    state.error = `Export failed: ${error.message}`;
  } finally {
    exporting = false;
    updateStatus();
  }
}

const uploadDialog = $('upload-dialog');
let uploadController = null;

async function sendToPrusa(target) {
  const label = target === 'easyprint' ? 'EasyPrint' : 'PrusaSlicer';
  const fileName = `${baseName()}_woodgrain_colormix.3mf`;
  const link = $('upload-continue');
  const progress = $('upload-progress');
  const status = $('upload-status');
  uploadController = new AbortController();
  const { signal } = uploadController;
  $('upload-title').textContent = `Sending to ${label}`;
  $('upload-file').textContent = fileName;
  $('upload-cancel').textContent = 'Cancel';
  link.hidden = true;
  progress.hidden = false;
  progress.removeAttribute('value');
  status.textContent = 'Preparing the 3MF…';
  status.classList.remove('error');
  uploadDialog.showModal();
  try {
    const blob = await build3mfBlob();
    if (signal.aborted) throw new DOMException('Upload cancelled.', 'AbortError');
    progress.value = 0;
    const result = await uploadToPrusa(blob, fileName, {
      signal,
      sourceUrl: location.protocol === 'https:' ? location.origin + location.pathname : undefined,
      onProgress: (percent) => {
        progress.value = percent;
        status.textContent = percent >= 100 ? 'Finishing upload…' : `Uploading ${formatBytes(blob.size)}… ${Math.round(percent)} %`;
      },
    });
    const url = target === 'easyprint' ? result.easyprintUrl : result.prusaslicerUrl;
    link.href = url;
    link.target = target === 'easyprint' ? '_blank' : '_self';
    link.textContent = target === 'easyprint' ? 'Continue to EasyPrint ↗' : 'Open PrusaSlicer';
    link.hidden = false;
    progress.hidden = true;
    $('upload-cancel').textContent = 'Close';
    $('upload-title').textContent = `Ready for ${label}`;
    // Browsers may block this automatic hand-off after a long upload; the link above always works.
    let opened = false;
    if (target === 'easyprint') opened = Boolean(window.open(url, '_blank', 'noopener,noreferrer'));
    else link.click();
    status.textContent =
      target === 'easyprint'
        ? `${opened ? 'EasyPrint opened in a new tab.' : 'Your model is ready.'} The link works for 30 minutes.`
        : 'Allow the browser to open PrusaSlicer. If nothing happens, use the button. The link works for 30 minutes.';
    exportNote = `Model sent to ${label}.`;
    link.focus();
  } catch (error) {
    if (error.name === 'AbortError') {
      uploadDialog.close();
      exportNote = 'Upload cancelled.';
    } else {
      progress.hidden = true;
      status.textContent = error.message;
      status.classList.add('error');
      $('upload-cancel').textContent = 'Close';
    }
  } finally {
    uploadController = null;
  }
}

// ---------------------------------------------------------------------------
// wiring
// ---------------------------------------------------------------------------

function selectSegment(attribute, value) {
  for (const button of document.querySelectorAll(`[${attribute}]`)) {
    button.setAttribute('aria-pressed', String(button.getAttribute(attribute) === value));
  }
}

function showPane(name) {
  for (const id of ['mask', '3d']) {
    $(`tab-${id}`).setAttribute('aria-selected', String(id === name));
    $(`pane-${id}`).classList.toggle('active', id === name);
  }
  viewer?.resize();
}

function init() {
  $('file-input').addEventListener('change', (event) => {
    loadFile(event.target.files?.[0]);
    event.target.value = '';
  });
  const dropzone = $('dropzone');
  for (const type of ['dragenter', 'dragover']) {
    window.addEventListener(type, (event) => {
      if (!event.dataTransfer?.types?.includes('Files')) return;
      event.preventDefault();
      dropzone.classList.add('dragging');
    });
  }
  window.addEventListener('dragleave', (event) => {
    if (!event.relatedTarget) dropzone.classList.remove('dragging');
  });
  window.addEventListener('drop', (event) => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
    dropzone.classList.remove('dragging');
    loadFile(event.dataTransfer.files?.[0]);
  });
  window.addEventListener('paste', (event) => {
    const file = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
    if (file) loadFile(file);
  });

  $('sample-button').addEventListener('click', () => loadSample(true));
  $('rotate-button').addEventListener('click', () => {
    if (!state.source) return;
    setSource(rotated(state.source.canvas, 1), state.source.name, state.source.generated);
  });
  $('reset-button').addEventListener('click', () => {
    state.settings = { ...DEFAULT_SETTINGS };
    saveSettings();
    updateControls();
    updateAppearance();
    scheduleRun();
  });

  for (const button of document.querySelectorAll('[data-mask-view]')) {
    button.addEventListener('click', () => {
      state.maskView = button.dataset.maskView;
      selectSegment('data-mask-view', state.maskView);
      drawMask();
    });
  }
  // press and hold the mask to compare it with the photo
  const peek = (on) => () => {
    if (peekPhoto === on) return;
    peekPhoto = on;
    drawMask();
  };
  maskCanvas.addEventListener('pointerdown', peek(true));
  for (const type of ['pointerup', 'pointerleave', 'pointercancel']) maskCanvas.addEventListener(type, peek(false));

  for (const button of document.querySelectorAll('[data-view-mode]')) {
    button.addEventListener('click', () => {
      state.viewMode = button.dataset.viewMode;
      selectSegment('data-view-mode', state.viewMode);
      updateAppearance();
    });
  }
  for (const button of document.querySelectorAll('[data-camera]')) {
    button.addEventListener('click', () => viewer?.setView(button.dataset.camera));
  }
  $('tab-mask').addEventListener('click', () => showPane('mask'));
  $('tab-3d').addEventListener('click', () => showPane('3d'));
  showPane('3d');

  const moreButton = $('more-button');
  const moreMenu = $('more-menu');
  const closeMenu = () => {
    moreMenu.hidden = true;
    moreButton.setAttribute('aria-expanded', 'false');
  };
  moreButton.addEventListener('click', (event) => {
    event.stopPropagation();
    moreMenu.hidden = !moreMenu.hidden;
    moreButton.setAttribute('aria-expanded', String(!moreMenu.hidden));
  });
  document.addEventListener('click', closeMenu);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMenu();
  });
  for (const button of document.querySelectorAll('[data-export]')) {
    button.addEventListener('click', () => runExport(button.dataset.export));
  }
  $('prusaslicer-button').hidden = !canOpenPrusaSlicer();

  $('upload-cancel').addEventListener('click', () => {
    if (uploadController) uploadController.abort();
    else uploadDialog.close();
  });
  uploadDialog.addEventListener('cancel', (event) => {
    if (uploadController) {
      event.preventDefault();
      uploadController.abort();
    }
  });

  const helpDialog = $('help-dialog');
  $('open-help').addEventListener('click', () => helpDialog.showModal());
  $('help-close').addEventListener('click', () => helpDialog.close());
  helpDialog.addEventListener('click', (event) => {
    if (event.target === helpDialog) helpDialog.close();
  });

  document.title = `${SOURCE_NAME} — wood photo to ColorMix relief`;
  updateAppearance();
  updateStatus();
  loadSample(false);
  initViewer();
}

init();
