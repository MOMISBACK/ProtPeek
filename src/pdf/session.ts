// SPDX-License-Identifier: MPL-2.0
import type { ScanPayload } from '../browser/sessionPayloads';
import { downloadPdf, MAX_PDF_BYTES, validatePdfBytes } from './download';

export function webDocumentUrl(raw?: string): string | undefined {
  if (!raw) return;
  try {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;
    url.hash = '';
    return url.href;
  } catch {
    return;
  }
}

/** A PDF reader may disallow script injection. Never follow a page-supplied link. */
export function hasPdfRoute(url: string): boolean {
  const { pathname, searchParams } = new URL(url);
  return /(?:\.pdf\/?$|\/pdf(?:\/|$)|\/fulltextpdf\/?$)/i.test(pathname)
    || ['format', 'type', 'output', 'download'].some(key => /^pdf$/i.test(searchParams.get(key) ?? ''))
    || /^render$/i.test(searchParams.get('pdf') ?? '');
}

export const PDF_OPEN_HINT = 'Use Open PDF or drop the file here to scan it locally.';
function errorMessage(error: unknown, local: boolean): string {
  if (error instanceof Error) {
    if (error.name === 'PasswordException') return 'This PDF requires a password. Open an unlocked copy.';
    if (error.message === 'PDF_LIMIT') return 'PDF exceeds the scan limits. Try a shorter file (up to 32 MiB and 250 pages).';
    if (error.message === 'PDF_NO_TEXT') return 'No readable text or structure links. Scanned pages may need OCR.';
    if (error.message === 'PDF_TIMEOUT') return 'PDF scan timed out. Try a shorter file.';
  }
  return local ? 'Could not read this PDF. Choose a valid, unlocked PDF.'
    : 'Could not retrieve a readable public PDF. ' + PDF_OPEN_HINT;
}

export class PdfScanSession {
  #request: AbortController | undefined;

  cancel(): void {
    this.#request?.abort();
  }

  async scan(
    source: string | File, tabId: number, isCurrent: () => boolean,
  ): Promise<ScanPayload> {
    this.cancel();
    const controller = new AbortController();
    this.#request = controller;
    const { signal } = controller;
    const stale = () => signal.aborted || !isCurrent();
    const empty = { tabId, structures: [] };
    try {
      if (stale()) return empty;
      // Preserve HTML and structure support for pre-PDF.js Chrome versions.
      if (typeof Promise.withResolvers !== 'function' || typeof URL.parse !== 'function') {
        return { ...empty, error: 'Update your browser to scan PDFs (Chrome 125 or later).' };
      }
      let data: Uint8Array<ArrayBuffer>;
      if (typeof source === 'string') {
        data = await downloadPdf(source, signal);
      } else {
        if (source.size > MAX_PDF_BYTES) throw new Error('PDF_LIMIT');
        data = new Uint8Array(await source.arrayBuffer());
        validatePdfBytes(data);
      }
      if (stale()) return empty;
      const { readPdf } = await import('./read');
      if (stale()) return empty;
      const structures = await readPdf(data, signal);
      return stale() ? empty : { tabId, structures };
    } catch (error) {
      return stale() ? empty : { ...empty, error: errorMessage(error, typeof source !== 'string') };
    } finally {
      if (this.#request === controller) this.#request = undefined;
    }
  }
}
