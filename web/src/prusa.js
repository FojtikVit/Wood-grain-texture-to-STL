// Hand a generated model to Prusa EasyPrint or desktop PrusaSlicer.
//
// The file is POSTed to Prusa's anonymous import endpoint, which stores it for
// 30 minutes and answers with an EasyPrint link and a prusaslicer:// link.
// No backend or API key is involved.
// Docs: https://slicer.printables.com/developers/import

export const PRUSA_IMPORT_URL = 'https://slicer.printables.com/import';
export const PRUSA_MAX_FILE_SIZE = 100_000_000;
export const SOURCE_NAME = 'Wood Grain Studio';

const ERRORS = {
  'file-too-large': 'The file exceeds Prusa’s 100 MB upload limit. Lower the mesh detail or download it instead.',
  'missing-file': 'Prusa received an empty file. Please try again.',
  'invalid-extension': 'Prusa did not recognise the file type.',
  'invalid-form': 'Prusa could not read the upload. Please try again.',
  'upload-failed': 'Prusa could not store the file. Please try again.',
  'config-missing': 'Prusa’s import service is unavailable right now. Please try again later.',
};

/** The prusaslicer:// handler only exists on desktop systems. */
export function canOpenPrusaSlicer(userAgent = navigator.userAgent, maxTouchPoints = navigator.maxTouchPoints) {
  if (/Android|iPhone|iPad|iPod/i.test(userAgent)) return false;
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return false; // iPadOS in desktop mode
  return /Windows|Macintosh|Linux|X11|CrOS/i.test(userAgent);
}

/** Accept only the destinations Prusa documents, so a bad response can never redirect elsewhere. */
export function parseImportResponse(value) {
  if (typeof value?.easyprint_url !== 'string' || typeof value?.prusaslicer_url !== 'string') {
    throw new Error('Prusa returned an incomplete response. Please try again.');
  }
  let web;
  let desktop;
  let file;
  try {
    web = new URL(value.easyprint_url);
    desktop = new URL(value.prusaslicer_url);
    file = new URL(desktop.searchParams.get('file') ?? '');
  } catch {
    throw new Error('Prusa returned an unreadable destination. Please try again.');
  }
  if (
    web.origin !== 'https://www.printables.com' ||
    web.pathname !== '/slice' ||
    desktop.protocol !== 'prusaslicer:' ||
    desktop.hostname !== 'open' ||
    file.origin !== 'https://slicer.printables.com' ||
    !file.pathname.startsWith('/import/temp/')
  ) {
    throw new Error('Prusa returned an unexpected destination. Please try again.');
  }
  return { easyprintUrl: value.easyprint_url, prusaslicerUrl: value.prusaslicer_url };
}

/**
 * @param {Blob} blob
 * @param {string} fileName must end in .3mf or .stl
 * @param {{signal?: AbortSignal, onProgress?: (percent: number) => void, sourceUrl?: string}} [options]
 * @returns {Promise<{easyprintUrl: string, prusaslicerUrl: string}>}
 */
export function uploadToPrusa(blob, fileName, { signal, onProgress = () => {}, sourceUrl } = {}) {
  if (signal?.aborted) return Promise.reject(new DOMException('Upload cancelled.', 'AbortError'));
  if (!blob.size) return Promise.reject(new Error('The exported file is empty.'));
  if (blob.size > PRUSA_MAX_FILE_SIZE) return Promise.reject(new Error(ERRORS['file-too-large']));

  const form = new FormData();
  form.append('file', blob, fileName);
  form.append('file_name', fileName);
  form.append('file_source_name', SOURCE_NAME);
  if (sourceUrl?.startsWith('https://')) form.append('file_source_url', sourceUrl);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    const cleanup = () => signal?.removeEventListener('abort', abort);
    xhr.open('POST', PRUSA_IMPORT_URL);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.timeout = 300_000;
    xhr.withCredentials = false; // the endpoint is anonymous
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.min(100, (event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      cleanup();
      try {
        let body;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          throw new Error(`Prusa returned an unreadable response (HTTP ${xhr.status}). Please try again.`);
        }
        if (xhr.status < 200 || xhr.status >= 300) {
          throw new Error(ERRORS[body?.error] ?? `Prusa upload failed (${body?.error ?? `HTTP ${xhr.status}`}). Please try again.`);
        }
        resolve(parseImportResponse(body));
      } catch (error) {
        reject(error);
      }
    };
    xhr.onerror = () => {
      cleanup();
      reject(new Error('Could not reach Prusa. Check your connection and try again.'));
    };
    xhr.ontimeout = () => {
      cleanup();
      reject(new Error('The upload to Prusa timed out. Please try again.'));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new DOMException('Upload cancelled.', 'AbortError'));
    };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      xhr.send(form);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}
