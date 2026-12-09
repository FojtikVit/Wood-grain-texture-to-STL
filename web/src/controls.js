// Declarative settings: one schema drives the defaults, the persisted state
// and the generated form controls.

export const FILAMENT_PRESETS = Object.freeze([
  { id: 'oak', name: 'Oak', colors: ['#d8b27c', '#6e4423'] },
  { id: 'walnut', name: 'Walnut', colors: ['#8d6040', '#38231a'] },
  { id: 'pine', name: 'Pine', colors: ['#e8cc94', '#aa763c'] },
  { id: 'cherry', name: 'Cherry', colors: ['#c98c61', '#6b2f20'] },
  { id: 'maple-ebony', name: 'Maple & ebony', colors: ['#ead7ae', '#2b211c'] },
  { id: 'driftwood', name: 'Driftwood', colors: ['#bdb6aa', '#5f574e'] },
]);

/**
 * type: range | select | checkbox | color
 * `when(settings)` hides a control that does not apply.
 */
export const CONTROLS = Object.freeze([
  // --- photo ---------------------------------------------------------------
  {
    key: 'workSize', group: 'photo', type: 'select', label: 'Working resolution', default: 1000,
    options: [[600, '600 px (fast)'], [800, '800 px'], [1000, '1000 px'], [1400, '1400 px'], [2000, '2000 px (slow)']],
    hint: 'Longest side used for processing. Smaller photos are never enlarged. Pixel settings below refer to this size.',
  },
  // --- mask ----------------------------------------------------------------
  {
    key: 'method', group: 'mask', type: 'select', label: 'Threshold', default: 'otsu',
    options: [
      ['otsu', 'Otsu (global)'],
      ['local', 'Local (adaptive)'],
      ['sauvola', 'Sauvola (fine lines)'],
      ['quantile', 'Fixed dark share'],
      ['mask', 'Already a mask'],
    ],
    hint: 'Otsu picks one global threshold and gives clean band-like regions. Local and Sauvola adapt to the neighbourhood: finer lines, more noise.',
  },
  {
    key: 'fill', group: 'mask', type: 'range', label: 'Dark share', min: 10, max: 90, step: 1, default: 50, unit: '%',
    when: (s) => s.method === 'quantile',
    hint: 'Fraction of the image that becomes dark grain.',
  },
  {
    key: 'flatten', group: 'mask', type: 'range', label: 'Even out lighting', min: 0, max: 20, step: 0.5, default: 5, unit: '%',
    when: (s) => s.method !== 'mask',
    hint: 'Removes slow brightness changes (vignetting, board-to-board differences) with a blur this wide, in % of the shorter side. 0 = off.',
  },
  {
    key: 'clahe', group: 'mask', type: 'checkbox', label: 'Boost local contrast', default: true,
    when: (s) => s.method !== 'mask',
    hint: 'Adaptive histogram equalisation (CLAHE).',
  },
  {
    key: 'blur', group: 'mask', type: 'range', label: 'Denoise', min: 0, max: 6, step: 0.1, default: 1, unit: 'px',
    when: (s) => s.method !== 'mask',
    hint: 'Blur before thresholding. Raise to 2–3 for noisy, porous wood.',
  },
  {
    key: 'minRadius', group: 'mask', type: 'range', label: 'Drop thin features', min: 0, max: 20, step: 0.5, default: 5, unit: 'px', physical: true,
    hint: 'Removes dark and light regions that are narrower than this radius everywhere. Long hairlines go, thick bands keep their exact shape.',
  },
  {
    key: 'cleanRadius', group: 'mask', type: 'range', label: 'Smooth edges', min: 0, max: 10, step: 1, default: 0, unit: 'px', physical: true,
    hint: 'Opening + closing with a disk: rounds ragged edges and trims thin spurs off thick regions.',
  },
  {
    key: 'invertMask', group: 'mask', type: 'checkbox', label: 'Swap dark and light', default: false,
    hint: 'Use for woods whose grain lines are lighter than the wood between them.',
  },
  {
    key: 'minAreaAuto', group: 'mask-advanced', type: 'checkbox', label: 'Automatic speck size', default: true,
    hint: 'Remove specks and pinholes smaller than 0.01 % of the image (at least 16 px).',
  },
  {
    key: 'minArea', group: 'mask-advanced', type: 'range', label: 'Remove specks below', min: 0, max: 2000, step: 4, default: 100, unit: 'px²',
    when: (s) => !s.minAreaAuto,
    hint: 'Area of the smallest dark or light island that is kept.',
  },
  {
    key: 'localBlock', group: 'mask-advanced', type: 'range', label: 'Neighbourhood size', min: 0, max: 301, step: 2, default: 0, unit: 'px',
    when: (s) => s.method === 'local' || s.method === 'sauvola',
    hint: 'Window of the adaptive methods. 0 = automatic (1/8 of the shorter side).',
  },
  {
    key: 'localOffset', group: 'mask-advanced', type: 'range', label: 'Local offset', min: -0.2, max: 0.2, step: 0.01, default: 0,
    when: (s) => s.method === 'local',
    hint: 'Shifts the local threshold: positive values give less dark grain.',
  },
  {
    key: 'fallbackFill', group: 'mask-advanced', type: 'range', label: 'Fallback dark share', min: 10, max: 90, step: 1, default: 50, unit: '%',
    when: (s) => s.method !== 'quantile' && s.method !== 'mask',
    hint: 'If a method leaves less than 15 % or more than 85 % dark, this fixed share is used instead, so the mask is never almost empty.',
  },
  // --- relief --------------------------------------------------------------
  {
    key: 'widthMm', group: 'relief', type: 'range', label: 'Width', min: 20, max: 360, step: 1, default: 100, unit: 'mm',
    hint: 'Model width. The depth follows the photo’s aspect ratio.',
  },
  {
    key: 'baseMm', group: 'relief', type: 'range', label: 'Base thickness', min: 0.2, max: 10, step: 0.1, default: 2, unit: 'mm',
    hint: 'Flat slab under the texture. Only adds material underneath.',
  },
  {
    key: 'amplitudeMm', group: 'relief', type: 'range', label: 'Relief amplitude', min: 0.1, max: 3, step: 0.05, default: 1, unit: 'mm',
    hint: 'Plateaus rise this far above the grain edges and valleys sink this far below: the texture band is twice this.',
  },
  {
    key: 'slope', group: 'relief', type: 'range', label: 'Slope', min: 0.05, max: 2, step: 0.05, default: 0.5, unit: 'mm/mm',
    hint: 'Height gained per mm of distance from a grain edge. Around 0.25 suits bold, knotty grain; 0.75 suits dense straight grain.',
  },
  {
    key: 'raise', group: 'relief', type: 'select', label: 'Raised part', default: 'dark',
    options: [['dark', 'Dark grain'], ['light', 'Light wood']],
    hint: 'Which side of the mask becomes the plateaus.',
  },
  {
    key: 'meshSize', group: 'relief', type: 'range', label: 'Mesh detail', min: 100, max: 1000, step: 20, default: 400, unit: 'pts',
    hint: 'Grid points along the longest side. Triangles and file size grow with its square.',
  },
  // --- colour mix ----------------------------------------------------------
  {
    key: 'preset', group: 'mix', type: 'select', label: 'Wood tone', default: 'oak',
    options: [...FILAMENT_PRESETS.map((p) => [p.id, p.name]), ['custom', 'Custom']],
  },
  { key: 'colorA', group: 'mix', type: 'color', label: 'Filament 1', default: FILAMENT_PRESETS[0].colors[0] },
  { key: 'colorB', group: 'mix', type: 'color', label: 'Filament 2', default: FILAMENT_PRESETS[0].colors[1] },
  {
    key: 'mixA', group: 'mix', type: 'range', label: 'Share of filament 1', min: 5, max: 95, step: 1, default: 65, unit: '%',
    hint: 'ColorMix ratio. PrusaSlicer turns it into the shortest repeating layer cycle within 3 % of it.',
  },
  {
    key: 'layerHeight', group: 'mix', type: 'range', label: 'Layer height', min: 0.05, max: 0.4, step: 0.01, default: 0.2, unit: 'mm',
    hint: 'Preview only: slice with the same layer height to get this pattern.',
  },
]);

export const DEFAULT_SETTINGS = Object.freeze(Object.fromEntries(CONTROLS.map((c) => [c.key, c.default])));

/** Keep only known keys with values of the right type and range. */
export function sanitizeSettings(raw) {
  const out = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== 'object') return out;
  for (const c of CONTROLS) {
    const v = raw[c.key];
    if (c.type === 'range' && typeof v === 'number' && Number.isFinite(v)) out[c.key] = Math.min(c.max, Math.max(c.min, v));
    else if (c.type === 'checkbox' && typeof v === 'boolean') out[c.key] = v;
    else if (c.type === 'select' && c.options.some(([value]) => value === v)) out[c.key] = v;
    else if (c.type === 'color' && typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) out[c.key] = v.toLowerCase();
  }
  return out;
}

/** UI settings -> parameters of the processing pipeline for an image of w x h working pixels. */
export function toPipelineParams(s, w, h) {
  return {
    workSize: s.workSize,
    extract: {
      method: s.method,
      fill: (s.method === 'quantile' ? s.fill : s.fallbackFill) / 100,
      flattenSigma: (s.flatten / 100) * Math.min(w, h),
      clahe: s.clahe,
      blur: s.blur,
      minArea: s.minAreaAuto ? null : s.minArea,
      minRadius: s.minRadius,
      cleanRadius: s.cleanRadius,
      invert: s.invertMask,
      localBlock: s.localBlock > 0 ? s.localBlock : null,
      localOffset: s.localOffset,
    },
    relief: {
      widthMm: s.widthMm,
      baseMm: s.baseMm,
      slope: s.slope,
      amplitudeMm: s.amplitudeMm,
      invert: s.raise === 'light',
      meshSize: s.meshSize,
    },
  };
}

/** Size of the working image for a source of sw x sh pixels. */
export function workingSize(sw, sh, workSize) {
  const longest = Math.max(sw, sh);
  if (!workSize || longest <= workSize) return { w: sw, h: sh };
  const scale = workSize / longest;
  return { w: Math.max(1, Math.round(sw * scale)), h: Math.max(1, Math.round(sh * scale)) };
}

const decimals = (step) => (String(step).split('.')[1] ?? '').length;

/**
 * Build the form controls into `containers[group]`.
 * @returns {{sync: (settings: object, context?: object) => void}}
 */
export function buildControls(containers, settings, onChange) {
  const rows = [];
  for (const c of CONTROLS) {
    const host = containers[c.group];
    if (!host) continue;
    const row = document.createElement('div');
    row.className = `control control-${c.type}`;
    const id = `ctl-${c.key}`;
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = c.label;
    if (c.hint) row.title = c.hint;
    let input;
    let number;
    let note;
    const emit = (value) => onChange(c.key, value);

    if (c.type === 'range') {
      input = document.createElement('input');
      input.type = 'range';
      number = document.createElement('input');
      number.type = 'number';
      number.inputMode = 'decimal';
      number.setAttribute('aria-label', `${c.label}${c.unit ? ` (${c.unit})` : ''}`);
      for (const el of [input, number]) {
        el.min = c.min;
        el.max = c.max;
        el.step = c.step;
      }
      input.addEventListener('input', () => emit(Number(input.value)));
      number.addEventListener('change', () => {
        const v = Number(number.value);
        if (Number.isFinite(v)) emit(Math.min(c.max, Math.max(c.min, v)));
      });
      const head = document.createElement('div');
      head.className = 'control-head';
      const valueBox = document.createElement('span');
      valueBox.className = 'control-value';
      valueBox.append(number);
      if (c.unit) {
        const unit = document.createElement('span');
        unit.className = 'unit';
        unit.textContent = c.unit;
        valueBox.append(unit);
      }
      head.append(label, valueBox);
      row.append(head, input);
      if (c.physical) {
        note = document.createElement('span');
        note.className = 'control-note';
        row.append(note);
      }
    } else if (c.type === 'select') {
      input = document.createElement('select');
      for (const [value, text] of c.options) {
        const option = document.createElement('option');
        option.value = String(value);
        option.textContent = text;
        input.append(option);
      }
      input.addEventListener('change', () => {
        const match = c.options.find(([value]) => String(value) === input.value);
        emit(match[0]);
      });
      row.append(label, input);
    } else if (c.type === 'checkbox') {
      input = document.createElement('input');
      input.type = 'checkbox';
      input.addEventListener('change', () => emit(input.checked));
      row.append(input, label);
    } else if (c.type === 'color') {
      input = document.createElement('input');
      input.type = 'color';
      input.addEventListener('input', () => emit(input.value));
      row.append(label, input);
    }
    input.id = id;
    host.append(row);
    rows.push({ c, row, input, number, note });
  }

  const sync = (s, context = {}) => {
    for (const { c, row, input, number, note } of rows) {
      row.hidden = c.when ? !c.when(s) : false;
      const v = s[c.key];
      if (c.type === 'checkbox') input.checked = v;
      else if (c.type === 'range') {
        input.value = v;
        if (document.activeElement !== number) number.value = Number(v).toFixed(decimals(c.step));
        if (note) note.textContent = context.pitchMm && v > 0 ? `≈ ${(v * context.pitchMm).toFixed(2)} mm on the print` : '';
      } else input.value = String(v);
    }
  };
  sync(settings);
  return { sync };
}
