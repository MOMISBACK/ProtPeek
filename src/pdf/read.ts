// SPDX-License-Identifier: MPL-2.0
import { getDocument, PDFWorker } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

import { extractPdfIdentifiers } from './extract';

const MAX_PARSE_TIME_MS = 45_000;

/** Use a fresh extension-local worker. No blob URL, remote script or viewer. */
export async function readPdf(bytes: Uint8Array<ArrayBuffer>, signal: AbortSignal) {
  signal.throwIfAborted();
  const port = new Worker(workerUrl, { type: 'module', name: 'ProtPeek PDF' });
  const worker = PDFWorker.create({ port, verbosity: 0 });
  let task: ReturnType<typeof getDocument> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopped = Promise.withResolvers<never>();
  const cancel = () => stopped.reject(new DOMException('Scan cancelled', 'AbortError'));
  const failed = () => stopped.reject(new Error('PDF_UNAVAILABLE'));
  try {
    port.addEventListener('error', failed);
    signal.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(() => stopped.reject(new Error('PDF_TIMEOUT')), MAX_PARSE_TIME_MS);
    task = getDocument({
      data: bytes, worker, verbosity: 0,
      disableFontFace: true, useSystemFonts: false, useWorkerFetch: false,
      useWasm: false, isOffscreenCanvasSupported: false, isImageDecoderSupported: false,
    });
    const parsed = task.promise.then(document => extractPdfIdentifiers(document, signal));
    return await Promise.race([parsed, stopped.promise]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    port.removeEventListener('error', failed);
    // A worker that cannot finish parsing must not hold up the next tab.
    void task?.destroy().catch(() => undefined);
    worker.destroy();
    port.terminate();
  }
}
