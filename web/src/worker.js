// Web Worker: keeps the heavy image processing and mesh building off the UI thread.

import { Pipeline } from './pipeline.js';

const pipeline = new Pipeline();

const toBytes = (gray) => {
  const out = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) out[i] = Math.min(255, Math.max(0, Math.round(gray[i] * 255)));
  return out;
};

self.onmessage = ({ data }) => {
  try {
    if (data.type === 'source') {
      pipeline.setSource(new Uint8ClampedArray(data.rgba), data.width, data.height);
      return;
    }
    if (data.type === 'run') {
      const started = performance.now();
      const { relief } = pipeline.run(data.params, (mask) => {
        const maskCopy = Uint8Array.from(mask.mask);
        const pre = toBytes(mask.pre);
        self.postMessage(
          {
            type: 'mask',
            seq: data.seq,
            w: mask.w,
            h: mask.h,
            mask: maskCopy,
            pre,
            method: mask.method,
            requestedMethod: mask.requestedMethod,
            fill: mask.fill,
            log: mask.log,
          },
          [maskCopy.buffer, pre.buffer],
        );
      });
      const z = Float32Array.from(relief.z);
      self.postMessage(
        {
          type: 'relief',
          seq: data.seq,
          z,
          nx: relief.nx,
          ny: relief.ny,
          pitchMm: relief.pitchMm,
          min: relief.min,
          max: relief.max,
          widthMm: relief.widthMm,
          depthMm: relief.depthMm,
          ms: performance.now() - started,
        },
        [z.buffer],
      );
      return;
    }
    if (data.type === 'export') {
      const bytes =
        data.format === 'stl'
          ? pipeline.exportStl(data.name)
          : pipeline.export3mf({ name: data.name, mix: data.mix, thumbnail: data.thumbnail });
      self.postMessage({ type: 'exported', seq: data.seq, format: data.format, bytes }, [bytes.buffer]);
    }
  } catch (error) {
    self.postMessage({ type: 'error', seq: data.seq, request: data.type, message: error?.message ?? String(error) });
  }
};
