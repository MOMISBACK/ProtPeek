// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasPdfRoute, PdfScanSession, webDocumentUrl } from '../../src/pdf/session';
import { MAX_PDF_BYTES } from '../../src/pdf/download';
import { articleFixture } from '../fixtures/articlePdf';

const read = vi.hoisted(() => vi.fn());
vi.mock('../../src/pdf/read', () => ({ readPdf: read }));
const file = () => new File([articleFixture()], 'article.pdf', { type: 'application/pdf' });

describe('PDF session', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    read.mockReset();
  });

  it.each(['https://journal.test/art.PDF?version=1', 'https://journal.test/pdf/abc',
    'https://journal.test/download?format=pdf', 'https://journal.test/abc/fullTextPDF',
    'https://journal.test/abc?pdf=render'])('recognizes %s', url => {
    expect(hasPdfRoute(url)).toBe(true);
  });

  it.each(['https://journal.test/paper?redirect=art.pdf', 'https://journal.test/my-pdf/how-to',
    'https://journal.test/read#article.pdf'])('does not use unrelated parts of %s', url => {
    expect(hasPdfRoute(url)).toBe(false);
  });

  it('only considers web URLs, retaining query parameters and dropping fragments', () => {
    expect(webDocumentUrl('https://journal.test/a.pdf?key=1#page=5')).toBe('https://journal.test/a.pdf?key=1');
    for (const raw of [undefined, 'not a URL', 'file:///paper.pdf', 'blob:https://journal.test/a.pdf',
      'https://name:secret@journal.test/a.pdf']) expect(webDocumentUrl(raw)).toBeUndefined();
  });

  it('never sends a local PDF to a server and checks size before reading', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const session = new PdfScanSession();
    const large = Object.defineProperty(file(), 'size', { value: MAX_PDF_BYTES + 1 });
    const readBytes = vi.spyOn(large, 'arrayBuffer');
    expect((await session.scan(large, -1, () => true)).error).toMatch(/32 MiB/);
    expect(readBytes).not.toHaveBeenCalled();
    const invalid = new File(['# HTML'], 'test.pdf');
    expect((await session.scan(invalid, -1, () => true)).error).toContain('valid');
    expect(read).not.toHaveBeenCalled();
    read.mockResolvedValue([]);
    expect(await session.scan(file(), -1, () => true)).toEqual({ tabId: -1, structures: [] });
    expect(read).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('cancels the previous worker and ignores late detections', async () => {
    const session = new PdfScanSession();
    const worker = Promise.withResolvers<unknown>();
    read.mockReturnValueOnce(worker.promise).mockResolvedValueOnce([]);
    const previous = session.scan(file(), 100, () => true);
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    const signal = read.mock.calls[0]![1] as AbortSignal;
    await session.scan(file(), 101, () => true);
    expect(signal.aborted).toBe(true);
    worker.resolve([{ id: '7ywy' }]);
    expect(await previous).toEqual({ tabId: 100, structures: [] });
  });

  it.each([
    [new Error('PDF_LIMIT'), '32 MiB'], [new Error('PDF_TIMEOUT'), 'timed out'],
    [new Error('PDF_NO_TEXT'), 'OCR'], [Object.assign(new Error(), { name: 'PasswordException' }), 'password'],
    [new Error('private paper'), 'unlocked'],
  ])('presents a specific, sanitized error', async (error, message) => {
    read.mockRejectedValueOnce(error);
    const result = await new PdfScanSession().scan(file(), 11, () => true);
    expect(result.error).toContain(message);
    expect(result.error).not.toContain('private paper');
  });
});
