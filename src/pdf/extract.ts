// SPDX-License-Identifier: MPL-2.0
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { ArticleStructureScanner, type ArticleLinkSnapshot, type ArticleStructureDetection } from '../article';
import { normalizePdfText } from './text';

export const PDF_LIMITS = {
  pages: 250,
  textCharacters: 2_000_000,
  annotations: 10_000,
  urlCharacters: 1_000_000,
  identifiers: 2_000,
} as const;

type PdfDocument = Pick<PDFDocumentProxy, 'numPages' | 'getPage'>;
type TextChunk = Pick<Awaited<ReturnType<PDFPageProxy['getTextContent']>>, 'items'>;

function annotationUrl(annotation: unknown): string | undefined {
  if (!annotation || typeof annotation !== 'object' ||
      !('subtype' in annotation) || annotation.subtype !== 'Link' ||
      !('url' in annotation) || typeof annotation.url !== 'string' ||
      !/^https?:\/\//i.test(annotation.url)) return undefined;
  return annotation.url;
}

/**
 * Read one page at a time. Only extracted strings and link destinations survive
 * cleanup. The caller owns the loading task and destroys it on abort or exit.
 * No annotation action is executed and no destination is fetched.
 */
export async function extractPdfIdentifiers(
  pdf: PdfDocument,
  signal: AbortSignal,
): Promise<ArticleStructureDetection[]> {
  signal.throwIfAborted();
  const count = pdf.numPages;
  if (!Number.isSafeInteger(count) || count < 0 || count > PDF_LIMITS.pages) {
    throw new Error('PDF_LIMIT');
  }
  const pages: string[] = [];
  const links: ArticleLinkSnapshot[] = [];
  let textCharacters = 0;
  let annotations = 0;
  let urlCharacters = 0;

  // getPage and getAnnotations have no AbortSignal parameter.
  let onAbort: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    onAbort = () => reject(new DOMException('PDF extraction cancelled', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    for (let number = 1; number <= count; number++) {
      signal.throwIfAborted();
      const page = await Promise.race([pdf.getPage(number), cancelled]);
      try {
        signal.throwIfAborted();
        // Bound decoded text as it arrives, even for one large compressed page.
        const chunks: string[] = [];
        const stream = page.streamTextContent() as ReadableStream<TextChunk>;
        await stream.pipeTo(new WritableStream<TextChunk>({
          write({ items }) {
            let chunk = '';
            for (const item of items) {
              if (!('str' in item)) continue;
              textCharacters += item.str.length + (item.hasEOL ? 1 : 0);
              if (textCharacters > PDF_LIMITS.textCharacters) throw new Error('PDF_LIMIT');
              chunk += item.str;
              if (item.hasEOL) chunk += '\n';
            }
            if (chunk) chunks.push(chunk);
          },
        }), { signal });
        signal.throwIfAborted();
        pages.push(normalizePdfText(chunks.join('')));

        const items: unknown[] = await Promise.race([page.getAnnotations(), cancelled]);
        signal.throwIfAborted();
        annotations += items.length;
        if (annotations > PDF_LIMITS.annotations) throw new Error('PDF_LIMIT');
        for (const item of items) {
          const href = annotationUrl(item);
          if (!href) continue;
          urlCharacters += href.length;
          if (urlCharacters > PDF_LIMITS.urlCharacters) throw new Error('PDF_LIMIT');
          links.push({ href });
        }
      } finally {
        page.cleanup();
      }
    }
  } finally {
    signal.removeEventListener('abort', onAbort!);
  }

  signal.throwIfAborted();
  // One scan preserves lists that continue onto the following page and
  // combines evidence for equivalent legacy/extended IDs in text and links.
  const text = pages.join('\n');
  const results = new ArticleStructureScanner().scan({ text, links });
  if (results.length > PDF_LIMITS.identifiers) throw new Error('PDF_LIMIT');
  if (results.length === 0 && !text.trim()) throw new Error('PDF_NO_TEXT');
  return results;
}
