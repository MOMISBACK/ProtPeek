// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it, vi } from 'vitest';

import {
  fetchFirstAvailable,
  type FetchCandidate,
} from '../../../src/structures/loaders/fetchStructure';

const binaryCandidate: FetchCandidate = {
  format: 'mmcif',
  isBinary: true,
  url: 'https://structures.test/model.bcif',
};

const textCandidate: FetchCandidate = {
  format: 'mmcif',
  isBinary: false,
  url: 'https://structures.test/model.cif',
};

describe('fetchFirstAvailable', () => {
  it('returns binary data from the first successful candidate', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(Uint8Array.from([1, 2, 3]).buffer),
    );
    const controller = new AbortController();

    const result = await fetchFirstAvailable(
      [binaryCandidate, textCandidate],
      controller.signal,
      fetcher,
    );

    expect(result).toMatchObject({
      format: 'mmcif',
      isBinary: true,
      url: binaryCandidate.url,
    });
    expect(result.data).toEqual(Uint8Array.from([1, 2, 3]));
    expect(result.downloadMs).toBeGreaterThanOrEqual(0);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(binaryCandidate.url, {
      cache: 'default',
      credentials: 'omit',
      redirect: 'follow',
      signal: controller.signal,
    });
  });

  it('falls back after an HTTP failure and reads text data', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response('data_model_test'));

    const result = await fetchFirstAvailable(
      [binaryCandidate, textCandidate],
      new AbortController().signal,
      fetcher,
    );

    expect(result).toMatchObject({
      data: 'data_model_test',
      isBinary: false,
      url: textCandidate.url,
    });
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      textCandidate.url,
      expect.objectContaining({ credentials: 'omit' }),
    );
  });

  it('falls back after a transport exception', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('connection reset'))
      .mockResolvedValueOnce(new Response('fallback'));

    await expect(
      fetchFirstAvailable(
        [binaryCandidate, textCandidate],
        new AbortController().signal,
        fetcher,
      ),
    ).resolves.toMatchObject({ data: 'fallback', isBinary: false });
  });

  it.each([[503, 404], [429, 404], [404, 503], [404, 429]])(
    'does not report missing data for HTTP %i then %i', async (first, last) => {
      const fetcher = vi.fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(null, { status: first }))
        .mockResolvedValueOnce(new Response(null, { status: last }));
      await expect(fetchFirstAvailable([binaryCandidate, textCandidate], new AbortController().signal, fetcher))
        .rejects.toMatchObject({ code: 'network', message: `Structure service returned HTTP ${first === 404 ? last : first}` });
    });

  it.each([404, 503])('preserves a file size failure when the fallback returns %i', async status => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('invalid', { headers: { 'content-length': String(512 * 1024 * 1024 + 1) } }))
      .mockResolvedValueOnce(new Response(null, { status }));
    await expect(fetchFirstAvailable([binaryCandidate, textCandidate], new AbortController().signal, fetcher))
      .rejects.toMatchObject({ code: 'file-too-large' });
  });

  it('reports not-found when all candidates return 404', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));

    await expect(
      fetchFirstAvailable(
        [binaryCandidate, textCandidate],
        new AbortController().signal,
        fetcher,
      ),
    ).rejects.toMatchObject({ code: 'not-found', name: 'StructureLoadError' });
  });

  it('does not misreport a final transport failure as an earlier 404', async () => {
    const failure = new TypeError('offline');
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockRejectedValueOnce(failure);

    await expect(
      fetchFirstAvailable(
        [binaryCandidate, textCandidate],
        new AbortController().signal,
        fetcher,
      ),
    ).rejects.toMatchObject({
      cause: failure,
      code: 'network',
      name: 'StructureLoadError',
    });
  });

  it('reports a successful but empty final body as invalid data', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(''));

    await expect(
      fetchFirstAvailable(
        [textCandidate],
        new AbortController().signal,
        fetcher,
      ),
    ).rejects.toMatchObject({
      code: 'invalid-file',
      name: 'StructureLoadError',
    });
  });

  it('rejects a remotely declared body above the safety limit before reading it', async () => {
    const response = new Response('not read', {
      headers: { 'content-length': String(512 * 1024 * 1024 + 1) },
    });
    const body = vi.spyOn(response, 'arrayBuffer');
    const cancel = vi.spyOn(response.body!, 'cancel');
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);

    await expect(
      fetchFirstAvailable(
        [binaryCandidate],
        new AbortController().signal,
        fetcher,
      ),
    ).rejects.toMatchObject({
      code: 'file-too-large',
      name: 'StructureLoadError',
    });
    expect(body).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([undefined, '1'])('bounds chunked bodies with Content-Length %s and cancels them', async (contentLength) => {
    const cancel = vi.fn();
    // Reusing an immutable 1 MiB chunk is valid for a stream producer. The
    // cumulative body exceeds the real cap without allocating 513 distinct
    // buffers or falsifying Uint8Array lengths.
    const chunk = new Uint8Array(1024 * 1024);
    let produced = 0;
    const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull(controller) {
        controller.enqueue(chunk);
        if (++produced === 515) controller.close();
      },
      cancel,
    });
    const response = new Response(stream, {
      headers: contentLength === undefined ? {} : { 'content-length': contentLength },
    });
    const readWholeBody = vi.spyOn(response, 'arrayBuffer');
    await expect(fetchFirstAvailable([binaryCandidate], new AbortController().signal,
      vi.fn<typeof fetch>().mockResolvedValue(response)))
      .rejects.toMatchObject({ code: 'file-too-large' });
    expect(cancel).toHaveBeenCalledOnce();
    expect(readWholeBody).not.toHaveBeenCalled();
    expect(produced).toBeLessThan(515);
  });

  it('decodes UTF-8 code points and a leading BOM split across response chunks', async () => {
    const encoded = new TextEncoder().encode('\uFEFFdata_é\n# α😀');
    const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) {
        for (const byte of encoded) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    });
    await expect(fetchFirstAvailable([textCandidate], new AbortController().signal,
      vi.fn<typeof fetch>().mockResolvedValue(new Response(stream))))
      .resolves.toMatchObject({ data: 'data_é\n# α😀' });
  });

  it('releases an unused HTTP-error response before falling back', async () => {
    const cancel = vi.fn();
    const response = new Response(new ReadableStream<Uint8Array<ArrayBuffer>>({ cancel }), { status: 503 });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response).mockResolvedValueOnce(new Response('fallback'));
    await expect(fetchFirstAvailable([binaryCandidate, textCandidate], new AbortController().signal, fetcher))
      .resolves.toMatchObject({ data: 'fallback' });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('maps cancellation during fetch to an aborted load', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => {
      controller.abort();
      throw new Error('transport closed because the signal was aborted');
    });

    await expect(
      fetchFirstAvailable([binaryCandidate], controller.signal, fetcher),
    ).rejects.toMatchObject({ code: 'aborted', name: 'StructureLoadError' });
  });

  it('honors cancellation that occurs while a response body is read', async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    const response = new Response(new ReadableStream<Uint8Array<ArrayBuffer>>({ cancel }));
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);
    const pending = fetchFirstAvailable([binaryCandidate], controller.signal, fetcher);
    const rejection = expect(pending).rejects.toMatchObject({ code: 'aborted', name: 'StructureLoadError' });
    await Promise.resolve();
    expect(response.body!.locked).toBe(true);
    controller.abort();
    await rejection;
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('reports an empty candidate set as a network configuration failure', async () => {
    await expect(
      fetchFirstAvailable(
        [],
        new AbortController().signal,
        vi.fn<typeof fetch>(),
      ),
    ).rejects.toMatchObject({ code: 'network', name: 'StructureLoadError' });
  });
});
