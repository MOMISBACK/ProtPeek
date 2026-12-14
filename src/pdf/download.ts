// SPDX-License-Identifier: MPL-2.0
export const MAX_PDF_BYTES = 32 * 1024 * 1024;
const PDF_TIMEOUT_MS = 25_000;
const HEADER_BYTES = 1_024;
const PDF_TYPES = new Set(['application/pdf', 'application/x-pdf', 'application/octet-stream', 'binary/octet-stream']);

/** Shared by explicitly selected local files and active-tab downloads. */
export function validatePdfBytes(bytes: Uint8Array): void {
  if (bytes.byteLength > MAX_PDF_BYTES) throw new Error('PDF_LIMIT');
  const header = new TextDecoder().decode(bytes.subarray(0, HEADER_BYTES));
  const signature = header.indexOf('%PDF-');
  if (signature < 0 || /<(?:!doctype\s+html|html|head|body)\b/i.test(header.slice(0, signature))) {
    throw new Error('PDF_UNAVAILABLE');
  }
}

async function readPdf(url: string, signal: AbortSignal, fetcher: typeof fetch): Promise<Uint8Array<ArrayBuffer>> {
  const target = new URL(url);
  if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password) {
    throw new Error('PDF_UNAVAILABLE');
  }
  target.hash = '';
  const response = await fetcher(target.href, {
    method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', referrer: '',
    cache: 'no-store', redirect: 'error', signal,
  });
  if (!response.body) throw new Error('PDF_UNAVAILABLE');
  const reader = response.body.getReader();
  const cancel = (): void => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  let complete = false;
  try {
    const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    if (signal.aborted || response.status !== 200 || response.redirected || (type && !PDF_TYPES.has(type))) {
      throw new Error('PDF_UNAVAILABLE');
    }
    if (Number(response.headers.get('content-length')) > MAX_PDF_BYTES) throw new Error('PDF_LIMIT');

    // Bound decoded bytes independently of Content-Length. Growing one buffer
    // avoids retaining an unbounded number of small chunks or their backing stores.
    let data = new Uint8Array(0);
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw new Error('PDF_UNAVAILABLE');
      if (done) break;
      const next = length + value.byteLength;
      if (next > MAX_PDF_BYTES) throw new Error('PDF_LIMIT');
      if (next > data.byteLength) {
        const capacity = Math.min(MAX_PDF_BYTES, Math.max(next, HEADER_BYTES, data.byteLength * 2));
        const grown = new Uint8Array(capacity);
        grown.set(data);
        data = grown;
      }
      data.set(value, length);
      if (length < HEADER_BYTES && next >= HEADER_BYTES) validatePdfBytes(data);
      length = next;
    }
    complete = true;
    if (length < HEADER_BYTES) validatePdfBytes(data.subarray(0, length));
    return length === data.byteLength ? data : data.slice(0, length);
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!complete) cancel();
    reader.releaseLock();
  }
}

// A transport exception or abort reason can contain a signed URL. Never expose
// it (including as a nested Error.cause) to the UI or the extension logs.
function publicError(error: unknown, signal: AbortSignal): Error {
  if (signal.aborted) return new DOMException('PDF download cancelled', 'AbortError');
  return new Error(error instanceof Error && error.message === 'PDF_LIMIT' ? 'PDF_LIMIT' : 'PDF_UNAVAILABLE');
}

/** The caller supplies the active tab URL. */
export async function downloadPdf(
  url: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<Uint8Array<ArrayBuffer>> {
  if (signal.aborted) throw publicError(undefined, signal);
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  const stopped = new Promise<never>((_, reject) => {
    controller.signal.onabort = () => reject(new Error('PDF_UNAVAILABLE'));
  });
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, PDF_TIMEOUT_MS);
  try {
    return await Promise.race([readPdf(url, controller.signal, fetcher), stopped]);
  } catch (error) {
    throw publicError(error, signal);
  } finally {
    clearTimeout(timer);
    controller.signal.onabort = null;
    signal.removeEventListener('abort', abort);
  }
}
