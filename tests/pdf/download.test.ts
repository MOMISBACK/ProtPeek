// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadPdf, MAX_PDF_BYTES, validatePdfBytes } from '../../src/pdf/download';

const activeUrl = 'https://journal.test/article?key=private#page=5';
const encode = (text: string) => new TextEncoder().encode(text);
const pdf = encode('%PDF-1.7\narticle\n%%EOF');
const download = (response: Response) =>
  downloadPdf(activeUrl, new AbortController().signal, vi.fn<typeof fetch>().mockResolvedValue(response));

describe('PDF byte validation', () => {
  it('accepts a complete header within the first 1024 bytes only', () => {
    expect(() => validatePdfBytes(encode(' '.repeat(1019) + '%PDF-'))).not.toThrow();
    expect(() => validatePdfBytes(encode(' '.repeat(1020) + '%PDF-'))).toThrow('PDF_UNAVAILABLE');
  });

  it.each(['', '%pdf-1.7', '<!DOCTYPE html>Sign in %PDF-', '<HTML lang="en">%PDF-'])(
    'rejects a missing signature or HTML prefix in %j', text => {
      expect(() => validatePdfBytes(encode(text))).toThrow('PDF_UNAVAILABLE');
    },
  );

  it('uses the same 32 MiB limit for local files, inclusive', () => {
    expect(MAX_PDF_BYTES).toBe(32 * 1024 * 1024);
    const bytes = new Uint8Array(MAX_PDF_BYTES + 1);
    bytes.set(pdf);
    expect(() => validatePdfBytes(bytes.subarray(0, MAX_PDF_BYTES))).not.toThrow();
    expect(() => validatePdfBytes(bytes)).toThrow('PDF_LIMIT');
  });
});

describe('active PDF download', () => {
  afterEach(() => { vi.useRealTimers(); });

  it.each(['https', 'http'])('reads only the requested %s resource without credentials, redirects or referrer', async protocol => {
    const url = activeUrl.replace('https:', `${protocol}:`);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(pdf, {
      headers: { 'Content-Type': 'Application/PDF; charset=utf-8' },
    }));
    await expect(downloadPdf(url, new AbortController().signal, fetcher)).resolves.toEqual(pdf);
    expect(fetcher).toHaveBeenCalledOnce();
    const [target, init] = fetcher.mock.calls[0]!;
    expect(target).toBe(url.split('#')[0]);
    expect(init).toMatchObject({
      method: 'GET', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      referrer: '', cache: 'no-store',
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.headers).toBeUndefined();
  });

  it.each(['file:///article.pdf', 'blob:https://journal.test/id', 'data:application/pdf;base64,JVBERi0=',
    'https://user@journal.test/x', 'https://:password@journal.test/x', '/relative', 'not an URL'])(
    'rejects %s without fetching', async url => {
      const fetcher = vi.fn<typeof fetch>();
      await expect(downloadPdf(url, new AbortController().signal, fetcher)).rejects.toThrow('PDF_UNAVAILABLE');
      expect(fetcher).not.toHaveBeenCalled();
    });

  it('retains the complete binary body across split header bytes without a size header', async () => {
    const bytes = new Uint8Array(2_503);
    bytes.set(pdf, 2);
    bytes[2_502] = 255;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    });
    await expect(download(new Response(stream, { headers: { 'Content-Type': 'application/octet-stream' } })))
      .resolves.toEqual(bytes);
  });

  it.each(['text/html', 'application/xhtml+xml', 'application/json'])(
    'rejects and releases %s even with a signature', async type => {
      const cancel = vi.fn();
      const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(pdf); }, cancel });
      await expect(download(new Response(stream, { headers: { 'content-type': type } }))).rejects.toThrow('PDF_UNAVAILABLE');
      expect(cancel).toHaveBeenCalledOnce();
    });

  it.each([206, 302, 401, 403, 404, 500])('rejects incomplete or failed response %i', async status => {
    await expect(download(new Response(pdf, { status }))).rejects.toThrow('PDF_UNAVAILABLE');
  });

  it('rejects a missing body, invalid data and unexpected redirects', async () => {
    await expect(download(new Response(null))).rejects.toThrow('PDF_UNAVAILABLE');
    await expect(download(new Response(encode('Not PDF'), { headers: { 'content-type': 'application/pdf' } })))
      .rejects.toThrow('PDF_UNAVAILABLE');
    const redirected = new Response(pdf);
    Object.defineProperty(redirected, 'redirected', { value: true });
    await expect(download(redirected)).rejects.toThrow('PDF_UNAVAILABLE');
  });

  it('cancels a declared oversized body before reading it', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ cancel });
    const response = new Response(stream, { headers: { 'Content-Length': String(MAX_PDF_BYTES + 1) } });
    await expect(download(response)).rejects.toThrow('PDF_LIMIT');
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
  });

  it.each([undefined, '4'])('bounds decoded streams when Content-Length is %s', async declared => {
    const cancel = vi.fn();
    const chunk = new Uint8Array(1024 * 1024);
    chunk.set(pdf);
    let count = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk);
        if (++count === 40) controller.close();
      },
      cancel,
    });
    const headers = new Headers();
    if (declared !== undefined) headers.set('Content-Length', declared);
    const response = new Response(stream, { headers });
    const readWhole = vi.spyOn(response, 'arrayBuffer');
    await expect(download(response)).rejects.toThrow('PDF_LIMIT');
    expect(readWhole).not.toHaveBeenCalled();
    expect(count).toBeLessThan(40);
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
  });

  it('sanitizes transport errors before they can expose an active tab URL', async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error(activeUrl));
    const error: unknown = await downloadPdf(activeUrl, new AbortController().signal, fetcher).catch((e: unknown) => e);
    expect(error).toEqual(new Error('PDF_UNAVAILABLE'));
    expect(error).not.toHaveProperty('cause');
    expect(String(error)).not.toContain('private');
  });

  it('does not fetch an already cancelled request or propagate its reason', async () => {
    const controller = new AbortController();
    controller.abort(new Error(activeUrl));
    const fetcher = vi.fn<typeof fetch>();
    await expect(downloadPdf(activeUrl, controller.signal, fetcher))
      .rejects.toMatchObject({ name: 'AbortError', message: 'PDF download cancelled' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('stops stalled fetches after 25 seconds even when the fetcher ignores abort', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<typeof fetch>().mockImplementation(() => new Promise<Response>(() => undefined));
    const pending = downloadPdf(activeUrl, new AbortController().signal, fetcher);
    const rejection = expect(pending).rejects.toThrow('PDF_UNAVAILABLE');
    await vi.advanceTimersByTimeAsync(25_000);
    await rejection;
    expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['timeout', 'cancel'])('releases stalled streams on %s', async reason => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ cancel });
    const controller = new AbortController();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(stream));
    const pending = downloadPdf(activeUrl, controller.signal, fetcher);
    const rejection = reason === 'cancel'
      ? expect(pending).rejects.toMatchObject({ name: 'AbortError' })
      : expect(pending).rejects.toThrow('PDF_UNAVAILABLE');
    await Promise.resolve();
    expect(stream.locked).toBe(true);
    if (reason === 'cancel') controller.abort();
    else await vi.advanceTimersByTimeAsync(25_000);
    await rejection;
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
