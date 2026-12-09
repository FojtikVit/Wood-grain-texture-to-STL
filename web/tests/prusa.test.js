import assert from 'node:assert/strict';
import test from 'node:test';
import { PRUSA_MAX_FILE_SIZE, canOpenPrusaSlicer, parseImportResponse, uploadToPrusa } from '../src/prusa.js';

const good = {
  file_url: 'https://slicer.printables.com/import/temp/abc.3mf',
  easyprint_url: 'https://www.printables.com/slice?file_url=https%3A%2F%2Fslicer.printables.com%2Fimport%2Ftemp%2Fabc.3mf',
  prusaslicer_url: 'prusaslicer://open?file=https%3A%2F%2Fslicer.printables.com%2Fimport%2Ftemp%2Fabc.3mf',
};

test('the desktop slicer button is offered on desktop systems only', () => {
  for (const agent of ['Mozilla/5.0 (Linux; Android 14)', 'iPhone', 'iPad', 'iPod']) assert.equal(canOpenPrusaSlicer(agent, 5), false);
  assert.equal(canOpenPrusaSlicer('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), false); // iPadOS
  assert.equal(canOpenPrusaSlicer('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0), true);
  assert.equal(canOpenPrusaSlicer('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10), true); // touch-screen laptop
  assert.equal(canOpenPrusaSlicer('Mozilla/5.0 (X11; Linux x86_64)', 0), true);
});

test('documented destinations are accepted', () => {
  assert.deepEqual(parseImportResponse(good), { easyprintUrl: good.easyprint_url, prusaslicerUrl: good.prusaslicer_url });
});

test('unexpected destinations are rejected', () => {
  const bad = [
    null,
    {},
    { ...good, easyprint_url: 42 },
    { ...good, easyprint_url: 'https://www.printables.com.evil.example/slice?file_url=x' },
    { ...good, easyprint_url: 'https://www.printables.com/other' },
    { ...good, easyprint_url: 'javascript:alert(1)' },
    { ...good, prusaslicer_url: 'https://example.com/open?file=https%3A%2F%2Fslicer.printables.com%2Fimport%2Ftemp%2Fa.3mf' },
    { ...good, prusaslicer_url: 'prusaslicer://open?file=https%3A%2F%2Fevil.example%2Fimport%2Ftemp%2Fa.3mf' },
    { ...good, prusaslicer_url: 'prusaslicer://open' },
    { ...good, prusaslicer_url: 'not a url' },
  ];
  for (const value of bad) assert.throws(() => parseImportResponse(value), /Prusa returned/);
});

test('oversize, empty and cancelled uploads never start', async () => {
  await assert.rejects(uploadToPrusa({ size: PRUSA_MAX_FILE_SIZE + 1 }, 'a.3mf'), /100 MB/);
  await assert.rejects(uploadToPrusa({ size: 0 }, 'a.3mf'), /empty/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(uploadToPrusa({ size: 12 }, 'a.3mf', { signal: controller.signal }), { name: 'AbortError' });
});
