// SPDX-License-Identifier: MPL-2.0
import { StructureLoadError, toStructureLoadError } from './errors';

const MAX_REMOTE_FILE_BYTES = 512 * 1024 * 1024;

export interface FetchCandidate {
  format: 'mmcif' | 'pdb';
  isBinary: boolean;
  url: string;
}

export interface FetchStructureResult extends FetchCandidate {
  data: string | Uint8Array<ArrayBuffer>;
  downloadMs: number;
}

function throwIfAborted(signal: AbortSignal, cause?: unknown): void {
  if (!signal.aborted) return;

  throw new StructureLoadError(
    'aborted',
    'Loading was cancelled',
    cause === undefined ? undefined : { cause },
  );
}

function rejectOversizedResponse(response: Response): void {
  const declaredLength = response.headers?.get('content-length');
  if (declaredLength === null || declaredLength === undefined) return;
  const bytes = Number(declaredLength);
  if (Number.isFinite(bytes) && bytes > MAX_REMOTE_FILE_BYTES) {
    discardResponse(response);
    throw new StructureLoadError(
      'file-too-large',
      'This structure is too large to open safely',
    );
  }
}

/** Release failed candidates without waiting for their unused bodies. */
function discardResponse(response: Response): void {
  try { void response.body?.cancel().catch(() => undefined); }
  catch { /* Best effort; preserve the original load error. */ }
}

async function readBoundedBody(
  response: Response,
  isBinary: boolean,
  signal: AbortSignal,
): Promise<string | Uint8Array<ArrayBuffer>> {
  if (response.body === null) return isBinary ? new Uint8Array(0) : '';
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  let complete = false;
  let cancelled = false;
  const cancel = (): void => {
    if (cancelled) return;
    cancelled = true;
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      throwIfAborted(signal);
      const { done, value } = await reader.read();
      throwIfAborted(signal);
      if (done) { complete = true; break; }
      length += value.byteLength;
      if (length > MAX_REMOTE_FILE_BYTES) {
        throw new StructureLoadError('file-too-large', 'This structure is too large to open safely');
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    // Response.text() uses UTF-8 too; decoding after joining preserves code points
    // split between network chunks, including a split leading UTF-8 BOM.
    return isBinary ? bytes : new TextDecoder().decode(bytes);
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!complete) cancel();
    reader.releaseLock();
  }
}

function rejectOversizedData(data: string | Uint8Array<ArrayBuffer>): void {
  const bytes = typeof data === 'string' ? new Blob([data]).size : data.byteLength;
  if (bytes > MAX_REMOTE_FILE_BYTES) {
    throw new StructureLoadError(
      'file-too-large',
      'This structure is too large to open safely',
    );
  }
}

export async function fetchFirstAvailable(
  candidates: readonly FetchCandidate[],
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<FetchStructureResult> {
  let failure: StructureLoadError | undefined;

  throwIfAborted(signal);

  for (const candidate of candidates) {
    throwIfAborted(signal);
    const startedAt = performance.now();
    try {
      const response = await fetcher(candidate.url, {
        cache: 'default',
        credentials: 'omit',
        redirect: 'follow',
        signal,
      });
      throwIfAborted(signal);
      if (!response.ok) {
        discardResponse(response);
        if (response.status !== 404) {
          failure ??= new StructureLoadError('network', `Structure service returned HTTP ${response.status}`);
        }
        continue;
      }

      rejectOversizedResponse(response);

      const data = await readBoundedBody(response, candidate.isBinary, signal);
      throwIfAborted(signal);

      rejectOversizedData(data);

      if (data.length === 0) {
        throw new StructureLoadError('invalid-file', 'The structure file is empty');
      }

      return {
        ...candidate,
        data,
        downloadMs: performance.now() - startedAt,
      };
    } catch (error) {
      if (signal.aborted) throwIfAborted(signal, error);
      const current = toStructureLoadError(error);
      if (current.code === 'aborted') throw current;
      // A fallback 404 cannot erase evidence that a file exists or that
      // the primary service was unavailable. Prefer actionable file errors.
      if (!failure || current.code === 'file-too-large' ||
        (current.code === 'invalid-file' && failure.code === 'network')) failure = current;
    }
  }

  if (failure) throw failure;
  if (!candidates.length) throw new StructureLoadError('network', 'No structure service configured');
  throw new StructureLoadError('not-found', 'Structure not found');
}
