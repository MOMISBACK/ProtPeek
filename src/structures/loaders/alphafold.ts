// SPDX-License-Identifier: MPL-2.0
import type { LoadedStructureData } from '../types';
import { AlphaFoldIdentifier, UniProtIdentifier } from '../identifiers';
import { StructureLoadError, toStructureLoadError } from './errors';
import { fetchFirstAvailable } from './fetchStructure';

const ALPHAFOLD_ORIGIN = 'https://alphafold.ebi.ac.uk';

interface AlphaFoldPrediction {
  bcifUrl?: unknown;
  cifUrl?: unknown;
  entryId?: unknown;
  modelEntityId?: unknown;
  uniprotAccession?: unknown;
}

function predictionIdentifier(prediction: AlphaFoldPrediction): AlphaFoldIdentifier | null {
  const entry = typeof prediction.entryId === 'string'
    ? AlphaFoldIdentifier.parse(prediction.entryId) : null;
  const model = typeof prediction.modelEntityId === 'string'
    ? AlphaFoldIdentifier.parse(prediction.modelEntityId) : null;
  if (entry && model && entry.canonicalValue !== model.canonicalValue) return null;
  return entry ?? model;
}

function trustedDownloadUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    return url.origin === ALPHAFOLD_ORIGIN ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function throwIfAborted(signal: AbortSignal, cause?: unknown): void {
  if (!signal.aborted) return;

  throw new StructureLoadError(
    'aborted',
    'Loading was cancelled',
    cause === undefined ? undefined : { cause },
  );
}

export async function loadAlphaFoldStructure(
  input: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<LoadedStructureData> {
  throwIfAborted(signal);
  const requestedModel = AlphaFoldIdentifier.parse(input);
  const accession = requestedModel?.accession ?? UniProtIdentifier.parse(input);
  if (!accession) {
    throw new StructureLoadError('invalid-file', 'Enter a valid UniProt or AlphaFold identifier');
  }
  const uniprotId = accession.canonicalValue;

  let metadataResponse: Response;
  try {
    metadataResponse = await fetcher(
      `${ALPHAFOLD_ORIGIN}/api/prediction/${encodeURIComponent(uniprotId)}`,
      {
        credentials: 'omit',
        signal,
      },
    );
    throwIfAborted(signal);
  } catch (error) {
    if (signal.aborted) throwIfAborted(signal, error);
    throw toStructureLoadError(error);
  }

  if (metadataResponse.status === 404) {
    throw new StructureLoadError('not-found', 'AlphaFold prediction not found');
  }
  if (!metadataResponse.ok) {
    throw new StructureLoadError('network', 'AlphaFold DB is unavailable');
  }

  let payload: unknown;
  try {
    payload = await metadataResponse.json();
    throwIfAborted(signal);
  } catch (error) {
    if (signal.aborted) throwIfAborted(signal, error);
    throw new StructureLoadError(
      'invalid-file',
      'AlphaFold returned invalid metadata',
      { cause: error },
    );
  }
  if (!Array.isArray(payload) || payload.length === 0) {
    throw new StructureLoadError('not-found', 'AlphaFold prediction not found');
  }

  const predictions = payload.filter(
    (item): item is AlphaFoldPrediction =>
      typeof item === 'object' && item !== null,
  ).flatMap(prediction => {
    const identifier = predictionIdentifier(prediction);
    if (!identifier || identifier.accession.canonicalValue !== uniprotId) return [];
    if (prediction.uniprotAccession !== undefined && (
      typeof prediction.uniprotAccession !== 'string'
      || UniProtIdentifier.parse(prediction.uniprotAccession)?.canonicalValue !== uniprotId
    )) return [];
    return [{ prediction, identifier }];
  });
  if (!predictions.length) {
    throw new StructureLoadError('invalid-file', 'AlphaFold returned no model linked to the requested accession');
  }
  const selected = requestedModel
    ? predictions.find(({ identifier }) => identifier.canonicalValue === requestedModel.canonicalValue)
    : predictions[0];
  if (!selected) {
    throw new StructureLoadError('not-found', 'The requested AlphaFold model was not found');
  }
  const { prediction, identifier } = selected;

  const bcifUrl = trustedDownloadUrl(prediction.bcifUrl);
  const cifUrl = trustedDownloadUrl(prediction.cifUrl);
  const candidates = [
    ...(bcifUrl === undefined
      ? []
      : [{ format: 'mmcif' as const, isBinary: true, url: bcifUrl }]),
    ...(cifUrl === undefined
      ? []
      : [{ format: 'mmcif' as const, isBinary: false, url: cifUrl }]),
  ];

  if (candidates.length === 0) {
    throw new StructureLoadError('invalid-file', 'AlphaFold returned no structure file');
  }

  const result = await fetchFirstAvailable(candidates, signal, fetcher);
  const entryId = identifier.canonicalValue;

  return {
    data: result.data,
    downloadMs: result.downloadMs,
    format: result.format,
    isBinary: result.isBinary,
    label: entryId,
    source: { kind: 'alphafold', id: entryId },
  };
}
