// SPDX-License-Identifier: MPL-2.0
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { PDFPageProxy } from 'pdfjs-dist';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it, vi } from 'vitest';
import { extractPdfIdentifiers, PDF_LIMITS } from '../../src/pdf/extract';
import { normalizePdfText } from '../../src/pdf/text';
import { articleFixture } from '../fixtures/articlePdf';

async function parsePdf(data: Uint8Array<ArrayBuffer>) {
  const task = getDocument({ data, verbosity: 0, disableFontFace: true, useSystemFonts: false, useWorkerFetch: false, useWasm: false });
  try {
    return await extractPdfIdentifiers(await task.promise, new AbortController().signal);
  } finally {
    await task.destroy();
  }
}

function page(text: string, annotations: unknown[] = []) {
  return {
    streamTextContent: () => new ReadableStream({
      start(controller) {
        controller.enqueue({ items: [{ str: text, hasEOL: false }] });
        controller.close();
      },
    }),
    getAnnotations: vi.fn(async () => annotations),
    cleanup: vi.fn(),
  };
}

function scan(pages: ReturnType<typeof page>[], signal = new AbortController().signal) {
  return extractPdfIdentifiers({
    numPages: pages.length,
    getPage: async n => pages[n - 1] as unknown as PDFPageProxy,
  }, signal);
}

describe('PDF extraction', () => {
  it('scans a real generated PDF, carries context across pages and merges link and text evidence', async () => {
    const hits = await parsePdf(articleFixture());
    expect(hits.map(item => item.id)).toEqual([
      '7ywy', 'P04637-2', '1aon', '1grl', 'AF-P04637-2-F1-model_v6', '1crn',
    ]);
    expect(hits[0]?.sources).toEqual(['text', 'link']);
    expect(hits.at(-1)?.sources).toEqual(['link']);
  });

  it('uses only absolute HTTP(S) link annotations without visiting their destinations', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    try {
      const results = await scan([page('', [
        { subtype: 'Link', url: 'https://www.rcsb.org/structure/7YWY' },
        { subtype: 'Link', url: 'http://www.rcsb.org/structure/1CRN' },
        { subtype: 'Link', url: '//www.rcsb.org/structure/1XYZ' },
        { subtype: 'Link', url: 'file://www.rcsb.org/structure/1AON' },
        { subtype: 'Link', unsafeUrl: 'https://www.rcsb.org/structure/1ABC' },
        { subtype: 'Text', url: 'https://www.rcsb.org/structure/2ABC' },
        { subtype: 'Link', url: 'javascript:alert(1)' },
        { subtype: 'Link', url: '/structure/1ABC' },
        null,
      ])]);
      expect(results.map(item => item.id)).toEqual(['7ywy', '1crn']);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });

  it('distinguishes no readable data from text without references', async () => {
    const empty = page(' \n\t ', [{ subtype: 'Link', url: 'https://example.test/' }]);
    await expect(scan([empty])).rejects.toThrow('PDF_NO_TEXT');
    expect(empty.cleanup).toHaveBeenCalledOnce();
    await expect(scan([page('A paper without structural identifiers')])).resolves.toEqual([]);
  });

  it('fails explicitly instead of returning partial results or skipping cleanup at a limit', async () => {
    const first = page('PDB 7YWY');
    const tooMuchText = page('A'.repeat(PDF_LIMITS.textCharacters));
    const last = page('PDB 1CRN');
    await expect(scan([first, tooMuchText, last])).rejects.toThrow('PDF_LIMIT');
    expect(first.cleanup).toHaveBeenCalledOnce();
    expect(tooMuchText.cleanup).toHaveBeenCalledOnce();
    expect(tooMuchText.getAnnotations).not.toHaveBeenCalled();
    expect(last.cleanup).not.toHaveBeenCalled();
  });

  it('bounds page count, annotation count, URL storage and results', async () => {
    const blank = page('');
    await expect(scan(Array.from({ length: PDF_LIMITS.pages + 1 }, () => blank))).rejects.toThrow('PDF_LIMIT');
    expect(blank.cleanup).not.toHaveBeenCalled();
    await expect(scan([page('', Array.from({ length: PDF_LIMITS.annotations + 1 }, () => null))]))
      .rejects.toThrow('PDF_LIMIT');
    await expect(scan([page('', [{ subtype: 'Link', url: 'https://example.org/' +
      'A'.repeat(PDF_LIMITS.urlCharacters) }])])).rejects.toThrow('PDF_LIMIT');
    const references = Array.from({ length: PDF_LIMITS.identifiers + 1 },
      (_, i) => 'pdb_' + String(i).padStart(8, '0'));
    await expect(scan([page(references.join(' '))])).rejects.toThrow('PDF_LIMIT');
  });

  it('honors cancellation before opening a page and during an unfinished stream', async () => {
    const controller = new AbortController();
    controller.abort();
    const untouched = page('');
    await expect(scan([untouched], controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(untouched.cleanup).not.toHaveBeenCalled();

    const pending = page('');
    const cancel = vi.fn();
    const stop = new AbortController();
    pending.streamTextContent = () => new ReadableStream({
      start() { queueMicrotask(() => stop.abort()); },
      cancel,
    });
    await expect(scan([pending], stop.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancel).toHaveBeenCalledOnce();
    expect(pending.cleanup).toHaveBeenCalledOnce();
    expect(pending.getAnnotations).not.toHaveBeenCalled();
  });

  it('interrupts a pending annotation read and cleans up the current page', async () => {
    const controller = new AbortController();
    const pending = page('PDB 1CRN');
    pending.getAnnotations.mockImplementation(() => {
      controller.abort();
      return new Promise(() => undefined);
    });
    await expect(scan([pending], controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(pending.cleanup).toHaveBeenCalledOnce();
  });
});

describe('PDF layout normalization', () => {
  it.each([
    ['EMD-\n14001', 'EMD-14001'],
    ['PDB 7Y\nWY', 'PDB 7YWY'],
    ['PDB 7Y-\nWY', 'PDB 7YWY'],
    ['PDB acces-\nsion no. 7YWY', 'PDB accession no. 7YWY'],
    ['Uni-\nProt P04637-\n2', 'UniProt P04637-2'],
    ['UniProt P04\n637-2', 'UniProt P04637-2'],
    ['AF-P04637-2-\nF1-model_v6', 'AF-P04637-2-F1-model_v6'],
    ['AF-\r\n P69905-F1', 'AF-P69905-F1'],
    ['https://www.rcsb.org/structure/\n7YWY', 'https://www.rcsb.org/structure/7YWY'],
    ['An ordinary end-\nof-line', 'An ordinary end-\nof-line'],
    ['Two adjacent\nwords', 'Two adjacent\nwords'],
    ['PDB 3\nand', 'PDB 3\nand'],
    ['PDB 2\nthe', 'PDB 2\nthe'],
    ['PDB 7\nYWY', 'PDB 7YWY'],
    ['UniProt P04637\u00ad\n2', 'UniProt P04637-2'],
    ['AF-\nP04637-\n2-F1', 'AF-P04637-2-F1'],
    ['https://example.test/\nPDB 7YWY', 'https://example.test/\nPDB 7YWY'],
  ])('rejoins only recognized references and labels in %s', (input, expected) => {
    expect(normalizePdfText(input)).toBe(expected);
  });
});

// Local opt-in only. Supply a directory containing PMC*.pdf, never download
// articles or bundle third-party publications in the source archive.
const fixtureDir = process.env.PROTPEEK_PDF_FIXTURES;
if (fixtureDir) {
  it.each([
    ['PMC9483110', ['7QIW', '7QIX', '7QIY', '7QIZ']],
    ['PMC13127576', ['9YOP', '9YRG', '9YP9', '9YR7', '9YP4', '9YRH']],
  ] as const)('finds deposited models in %s', async (pmc, expected) => {
    const file = (await readdir(fixtureDir)).find(name => name.startsWith(pmc) && name.endsWith('.pdf'));
    if (!file) throw new Error('Missing local fixture ' + pmc);
    const results = await parsePdf(new Uint8Array(await readFile(join(fixtureDir, file))));
    const ids = results.map(hit => hit.displayId);
    expect(ids).toEqual(expect.arrayContaining([...expected]));
    expect(new Set(ids).size).toBe(ids.length);
    console.info(pmc, ids);
  }, 30_000);
}
