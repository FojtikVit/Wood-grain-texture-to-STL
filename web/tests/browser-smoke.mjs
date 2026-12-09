// End-to-end smoke test in headless Chromium against the production build.
//
//   npm run build && npm run test:browser
//
// Needs a Playwright browser once: `npx playwright install chromium-headless-shell`.
// Screenshots and downloads go to web/artifacts/ (git-ignored). The Prusa
// import endpoint is mocked, nothing is uploaded.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { chromium } from 'playwright';
import { preview } from 'vite';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const artifacts = path.join(root, 'artifacts');
fs.mkdirSync(artifacts, { recursive: true });

const server = await preview({ root, preview: { port: 4317, strictPort: false, host: '127.0.0.1' } });
const url = process.env.APP_URL ?? server.resolvedUrls.local[0];
const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const failures = [];
const step = async (name, fn) => {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`FAIL ${name}\n     ${String(error.message).split('\n').join('\n     ')}`);
  }
};

const ready = (page) =>
  page.waitForFunction(
    () => {
      const status = document.getElementById('status');
      return status && !status.classList.contains('busy') && /Ready|Saved|sent/i.test(status.textContent);
    },
    null,
    { timeout: 60_000 },
  );

/** Share of distinct colours along a canvas diagonal: > 1 means the canvas is not blank. */
const canvasVariety = (page, selector) =>
  page.evaluate(async (sel) => {
    const canvas = document.querySelector(sel);
    const bitmap = await createImageBitmap(canvas);
    const probe = new OffscreenCanvas(64, 64);
    const context = probe.getContext('2d');
    context.drawImage(bitmap, 0, 0, 64, 64);
    const { data } = context.getImageData(0, 0, 64, 64);
    const colours = new Set();
    for (let i = 0; i < data.length; i += 4) colours.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    return colours.size;
  }, selector);

const setRange = (page, key, value) =>
  page.evaluate(
    ([id, v]) => {
      const input = document.getElementById(id);
      input.value = v;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    },
    [`ctl-${key}`, String(value)],
  );

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  let uploaded = null;
  await page.route('https://slicer.printables.com/import', async (route) => {
    const request = route.request();
    uploaded = { method: request.method(), size: request.postDataBuffer()?.length ?? 0, accept: request.headers().accept };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({
        file_url: 'https://slicer.printables.com/import/temp/test.3mf',
        easyprint_url: 'https://www.printables.com/slice?file_url=https%3A%2F%2Fslicer.printables.com%2Fimport%2Ftemp%2Ftest.3mf',
        prusaslicer_url: 'prusaslicer://open?file=https%3A%2F%2Fslicer.printables.com%2Fimport%2Ftemp%2Ftest.3mf',
        file_name: 'test.3mf',
      }),
    });
  });
  await page.route('https://www.printables.com/**', (route) => route.fulfill({ status: 200, body: 'EasyPrint stub' }));

  await step('the sample loads and the whole pipeline runs', async () => {
    await page.goto(url);
    await ready(page);
    assert.match(await page.textContent('#mask-info'), /\d+ × \d+ px · \d+ % dark/);
    assert.match(await page.textContent('#model-info'), /100 × [\d.]+ × [\d.]+ mm · [\d,]+ triangles/);
    assert.ok((await canvasVariety(page, '#mask-canvas')) >= 2, 'mask canvas is blank');
  });

  await step('the 3D preview renders', async () => {
    assert.equal(await page.isVisible('#viewer-fallback'), false, 'WebGL fallback is showing');
    await page.waitForTimeout(300);
    assert.ok((await canvasVariety(page, '#viewer-canvas')) > 8, '3D canvas is blank');
    await page.screenshot({ path: path.join(artifacts, 'desktop.png') });
  });

  await step('settings recompute the model', async () => {
    const before = await page.textContent('#model-info');
    await setRange(page, 'widthMm', 60);
    await setRange(page, 'slope', 0.25);
    await page.waitForFunction((text) => document.getElementById('model-info').textContent !== text, before);
    await ready(page);
    assert.match(await page.textContent('#model-info'), /^60 × /);
    await page.selectOption('#ctl-method', 'sauvola');
    await ready(page);
    await page.selectOption('#ctl-method', 'otsu');
    await ready(page);
  });

  await step('view modes and camera presets work', async () => {
    for (const mode of ['plain', 'height', 'print']) await page.click(`[data-view-mode="${mode}"]`);
    await page.click('[data-camera="top"]');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(artifacts, 'desktop-top.png') });
    await page.click('[data-camera="iso"]');
    for (const view of ['photo', 'pre', 'mask']) await page.click(`[data-mask-view="${view}"]`);
  });

  let triangles = 0;
  await step('STL download is a complete binary STL', async () => {
    triangles = Number((await page.textContent('#model-info')).match(/([\d,]+) triangles/)[1].replace(/,/g, ''));
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-export="stl"]')]);
    const file = path.join(artifacts, download.suggestedFilename());
    await download.saveAs(file);
    const bytes = fs.readFileSync(file);
    assert.match(download.suggestedFilename(), /_woodgrain\.stl$/);
    assert.equal(bytes.readUInt32LE(80), triangles);
    assert.equal(bytes.length, 84 + 50 * triangles);
    await ready(page);
  });

  await step('3MF download carries the mesh and the ColorMix recipe', async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-export="3mf"]')]);
    const file = path.join(artifacts, download.suggestedFilename());
    await download.saveAs(file);
    const zip = unzipSync(new Uint8Array(fs.readFileSync(file)));
    const names = Object.keys(zip);
    for (const name of ['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model', 'Metadata/Prusa_Slicer_full_spectrum.json', 'Metadata/thumbnail.png']) {
      assert.ok(names.includes(name), `missing ${name}`);
    }
    const model = new TextDecoder().decode(zip['3D/3dmodel.model']);
    assert.equal(model.match(/<triangle /g).length, triangles);
    assert.equal(model.match(/slic3rpe:mmu_segmentation="0C"/g).length, triangles);
    const spectrum = JSON.parse(new TextDecoder().decode(zip['Metadata/Prusa_Slicer_full_spectrum.json']));
    assert.equal(spectrum.physical_extruders.length, 2);
    assert.deepEqual(spectrum.virtual_extruders[0].components, [
      { extruder: 1, ratio: 0.65 },
      { extruder: 2, ratio: 0.35 },
    ]);
    assert.deepEqual([...zip['Metadata/thumbnail.png'].slice(1, 4)], [0x50, 0x4e, 0x47]);
    await ready(page);
  });

  await step('EasyPrint hand-off uploads the 3MF and offers the link', async () => {
    const popup = page.waitForEvent('popup', { timeout: 15_000 }).catch(() => null);
    await page.click('[data-export="easyprint"]');
    await page.waitForSelector('#upload-continue:not([hidden])', { timeout: 30_000 });
    assert.equal(uploaded?.method, 'POST');
    assert.ok(uploaded.size > 10_000, 'upload body is too small');
    assert.match(uploaded.accept, /application\/json/);
    assert.match(await page.getAttribute('#upload-continue', 'href'), /^https:\/\/www\.printables\.com\/slice\?/);
    await page.screenshot({ path: path.join(artifacts, 'handoff.png') });
    await (await popup)?.close();
    await page.click('#upload-cancel');
    assert.equal(await page.evaluate(() => document.getElementById('upload-dialog').open), false);
  });

  await step('a photo can be loaded from disk', async () => {
    // 200 x 120 striped PNG drawn in the page, fed through the real file input
    const dataUrl = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 200;
      canvas.height = 120;
      const c = canvas.getContext('2d');
      for (let x = 0; x < 200; x++) {
        const v = 150 + 70 * Math.sin(x / 7 + Math.sin(x / 31) * 2);
        c.fillStyle = `rgb(${v}, ${v * 0.8}, ${v * 0.6})`;
        c.fillRect(x, 0, 1, 120);
      }
      return canvas.toDataURL('image/png');
    });
    await page.setInputFiles('#file-input', {
      name: 'stripes.png',
      mimeType: 'image/png',
      buffer: Buffer.from(dataUrl.split(',')[1], 'base64'),
    });
    await page.waitForFunction(() => document.getElementById('source-name').textContent === 'stripes.png');
    await ready(page);
    assert.match(await page.textContent('#mask-info'), /^200 × 120 px/);
    await page.click('#rotate-button');
    await page.waitForFunction(() => /^120 × 200 px/.test(document.getElementById('mask-info').textContent));
    await ready(page);
  });

  await step('a non-image file is rejected with a message', async () => {
    await page.setInputFiles('#file-input', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await page.waitForFunction(() => document.getElementById('status').classList.contains('error'));
    assert.match(await page.textContent('#status'), /not an image/);
  });

  await step('settings survive a reload and can be reset', async () => {
    await page.reload();
    await ready(page);
    assert.equal(await page.inputValue('#ctl-widthMm'), '60');
    await page.click('#reset-button');
    await ready(page);
    assert.equal(await page.inputValue('#ctl-widthMm'), '100');
  });

  await step('no console errors', async () => {
    assert.deepEqual(errors, []);
  });

  await step('phone layout works', async () => {
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const mobile = await phone.newPage();
    await mobile.goto(url);
    await ready(mobile);
    const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `page scrolls sideways by ${overflow}px`);
    await mobile.screenshot({ path: path.join(artifacts, 'phone.png') });
    await mobile.click('#tab-mask');
    assert.ok(await mobile.isVisible('#mask-canvas'));
    await mobile.screenshot({ path: path.join(artifacts, 'phone-mask.png') });
    await phone.close();
  });
} finally {
  await browser.close();
  await server.close();
}

if (failures.length) {
  console.error(`\n${failures.length} step(s) failed`);
  process.exit(1);
}
console.log('\nall browser checks passed');
