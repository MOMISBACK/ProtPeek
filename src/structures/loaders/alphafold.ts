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
  latestVersion?: unknown;
  uniprotAccession?: unknown;
}

function predictionIdentifier(prediction: AlphaFoldPrediction): AlphaFoldIdentifier | null {
  const entry = typeof prediction.entryId === 'string'
    ? AlphaFoldIdentifier.parse(prediction.entryId) : null;
  const model = typeof prediction.modelEntityId === 'string'
    ? AlphaFoldIdentifier.parse(prediction.modelEntityId) : null;
  if ((prediction.entryId != null && !entry) || (prediction.modelEntityId != null && !model)) return null;
  if (entry && model && entry.canonicalValue !== model.canonicalValue) return null;
  return entry ?? model;
}

function trustedDownloadUrl(
  value: unknown,
  model: AlphaFoldIdentifier,
  extension: 'bcif' | 'cif',
  latestVersion: unknown,
): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if (url.origin !== ALPHAFOLD_ORIGIN || url.username || url.password) return undefined;
    const filename = decodeURIComponent(url.pathname.split('/').pop() ?? '');
    if (!filename.toLowerCase().endsWith(`.${extension}`)) return undefined;
    // A versioned filename is a second assertion of model identity. Do not
    // treat a same-host link to a different isoform or fragment as a fallback.
    if (/^AF-/i.test(filename) || model.version !== undefined) {
      const file = AlphaFoldIdentifier.parse(filename);
      if (!file || file.modelId !== model.modelId || file.version === undefined) return undefined;
      if (model.version !== undefined && file.version !== model.version) return undefined;
      if (latestVersion !== undefined && file.version !== latestVersion) return undefined;
    }
    return url.href;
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
    ? predictions.find(({ identifier }) => identifier.modelId === requestedModel.modelId)
    : predictions.find(({ identifier }) => identifier.fragment === 1) ?? predictions[0];
  if (!selected) {
    throw new StructureLoadError('not-found', 'The requested AlphaFold model was not found');
  }
  const { prediction, identifier } = selected;
  const version = requestedModel?.version;
  if (version !== undefined && (
    (identifier.version !== undefined && identifier.version !== version) ||
    (prediction.latestVersion !== undefined && prediction.latestVersion !== version)
  )) {
    // allVersions can include archived files for which the API provides no URL.
    throw new StructureLoadError('not-found', 'The requested AlphaFold model version is unavailable');
  }

  const target = requestedModel?.version !== undefined ? requestedModel : identifier;
  const bcifUrl = trustedDownloadUrl(prediction.bcifUrl, target, 'bcif', prediction.latestVersion);
  const cifUrl = trustedDownloadUrl(prediction.cifUrl, target, 'cif', prediction.latestVersion);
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
  const entryId = target.canonicalValue;

  return {
    data: result.data,
    downloadMs: result.downloadMs,
    format: result.format,
    isBinary: result.isBinary,
    label: entryId,
    source: { kind: 'alphafold', id: entryId },
  };
}
