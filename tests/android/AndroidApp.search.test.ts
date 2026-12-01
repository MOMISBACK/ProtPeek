// SPDX-License-Identifier: MPL-2.0
import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProteinResult, SearchOptions, SearchResponse } from '../../src/search';
import type { StructureViewer } from '../../src/viewer/StructureViewer';

const mocks = vi.hoisted(() => ({
  createViewer: vi.fn<() => object>(),
  searchProteins: vi.fn<(query: string, options?: SearchOptions) => Promise<SearchResponse>>(),
  structuresForProtein: vi.fn<(protein: ProteinResult | string, options?: SearchOptions) => Promise<SearchResponse>>(),
  search: vi.fn(),
  structuresForArticle: vi.fn(),
}));

vi.mock('../../src/search', () => ({
  createSearchClient: () => ({
    searchProteins: mocks.searchProteins,
    structuresForProtein: mocks.structuresForProtein,
    search: mocks.search,
    structuresForArticle: mocks.structuresForArticle,
  }),
}));
vi.mock('../../src/viewer/LazyStructureViewer', () => ({
  LazyStructureViewer: class { constructor() { return mocks.createViewer(); } },
}));

import { AndroidApp } from '../../src/android/AndroidApp';

const protein = (accession: string, organism: string): ProteinResult => ({
  kind: 'protein', id: `uniprot:${accession}`, accession,
  title: 'Chaperonin GroEL', gene: 'groEL', organism: { name: organism },
  reviewed: true, sequenceLength: 548,
  url: `https://www.uniprot.org/uniprotkb/${accession}`,
});
const coli = protein('P0A6F5', 'Escherichia coli (strain K12)');
const salmonella = protein('P0A6F6', 'Salmonella enterica');

function response(proteins: ProteinResult[] = [], extra: Partial<SearchResponse> = {}): SearchResponse {
  return { query: 'groEL', proteins, articles: [], structures: [], issues: [], hasMore: false, state: 'complete', ...extra };
}
function required<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (found === null) throw new Error(`Missing element: ${selector}`);
  return found;
}
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(res => { resolve = res; });
  return { promise, resolve };
}
const flush = (): Promise<void> => new Promise(resolve => setImmediate(resolve));

describe('Android UniProt selection and structure lookup', () => {
  let app: AndroidApp | undefined;
  let root: HTMLElement;

  beforeEach(() => {
    vi.clearAllMocks();
    const { document, window } = parseHTML('<!doctype html><html><body><div id="app"></div></body></html>');
    vi.stubGlobal('document', document);
    vi.stubGlobal('window', window);
    vi.stubGlobal('Event', window.Event);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
    vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} });
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value); },
    });
    root = required(document, '#app');
    const viewer = { setAutoRotate: vi.fn(), cancelCurrentTask: vi.fn() } as unknown as StructureViewer;
    mocks.createViewer.mockReturnValue({
      withViewer: vi.fn(async (operation: (value: StructureViewer) => unknown) => operation(viewer)),
      setBackground: vi.fn(async () => undefined), resize: vi.fn(), dispose: vi.fn(),
    });
    mocks.searchProteins.mockResolvedValue(response([coli, salmonella]));
    mocks.structuresForProtein.mockResolvedValue(response([coli]));
  });

  afterEach(() => { app?.dispose(); app = undefined; vi.unstubAllGlobals(); });

  async function mount(): Promise<void> {
    app = new AndroidApp(root);
    await app.initialize();
    for (const input of root.querySelectorAll('input')) {
      if (typeof input.blur !== 'function') input.blur = () => undefined;
    }
    await flush();
  }
  async function submit(query = 'groEL', organism = ''): Promise<void> {
    required<HTMLInputElement>(root, '#android-query').value = query;
    required<HTMLInputElement>(root, '#android-organism').value = organism;
    required(root, '.android-search-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
  }
  function candidates(): string[] {
    return [...root.querySelectorAll<HTMLElement>('.android-result[data-kind="protein"]')].map(item => item.dataset.id ?? '');
  }
  function choose(accession: string): void {
    required<HTMLButtonElement>(root, `.android-result[data-kind="protein"][data-id="${accession}"] .android-result-action`).click();
  }
  function visibleStructures(): string[] {
    return [...root.querySelectorAll<HTMLElement>('.android-result[data-kind="structure"]')]
      .filter(item => item.closest('[hidden]') === null)
      .map(item => item.dataset.id ?? '');
  }

  it('keeps the prominent local-file action wired to the native picker before recent structures', async () => {
    localStorage.setItem('protpeek:android:recent:v1', JSON.stringify([
      { identifier: '1AON', label: 'Previously opened structure', openedAt: Date.now() },
    ]));
    const openFile = vi.fn();
    window.ProtPeekAndroid = { openFile, ready: vi.fn(), exportFile: vi.fn(), shareFile: vi.fn() };
    await mount();
    const open = required<HTMLButtonElement>(root, '#android-local-file');
    expect(open.textContent).toContain('Open a structure from a local file');
    expect(open.closest('[hidden]')).toBeNull();
    const navigationOrder = [...root.querySelectorAll('#android-local-file, .android-recent')];
    expect(navigationOrder[0]).toBe(open);
    expect(navigationOrder[1]).toBe(required(root, '.android-recent'));
    open.click();
    expect(openFile).toHaveBeenCalledOnce();
    expect(mocks.searchProteins).not.toHaveBeenCalled();
    expect(mocks.structuresForProtein).not.toHaveBeenCalled();
  });

  it('keeps a collapsed organism filter effective when the search is submitted', async () => {
    await mount();
    const toggle = required<HTMLButtonElement>(root, '#android-organism-toggle');
    const panel = required(root, '#android-organism-panel');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);
    toggle.click();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hidden).toBe(false);
    const organism = required<HTMLInputElement>(root, '#android-organism');
    organism.value = 'Escherichia coli';
    organism.dispatchEvent(new Event('input', { bubbles: true }));
    toggle.click();
    expect(panel.hidden).toBe(true);
    required<HTMLInputElement>(root, '#android-query').value = 'groEL';
    required(root, '.android-search-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(mocks.searchProteins).toHaveBeenCalledWith('groEL', expect.objectContaining({ organism: 'Escherichia coli' }));
  });

  it('clears a typed query without submitting an extra request', async () => {
    await mount();
    const query = required<HTMLInputElement>(root, '#android-query');
    const clear = required<HTMLButtonElement>(root, '#android-clear-query');
    expect(clear.hidden).toBe(true);
    query.value = 'groEL';
    query.dispatchEvent(new Event('input', { bubbles: true }));
    expect(clear.hidden).toBe(false);
    clear.click();
    expect(query.value).toBe('');
    expect(clear.hidden).toBe(true);
    expect(mocks.searchProteins).not.toHaveBeenCalled();
    expect(mocks.structuresForProtein).not.toHaveBeenCalled();
  });

  it('restores local imports when Clear cancels a search and ignores the late response', async () => {
    localStorage.setItem('protpeek:android:recent:v1', JSON.stringify([
      { identifier: '1AON', label: 'Previously opened structure', openedAt: Date.now() },
    ]));
    const pending = deferred<SearchResponse>();
    mocks.searchProteins.mockReturnValueOnce(pending.promise);
    await mount(); await submit('groEL', 'Escherichia coli');
    const shell = required(root, '.android-app');
    const importButton = required<HTMLButtonElement>(root, '#android-local-file');
    expect(shell.dataset.searchState).toBe('loading');
    expect(importButton.closest('[hidden]')).not.toBeNull();
    const signal = mocks.searchProteins.mock.calls[0]?.[1]?.signal;
    expect(signal?.aborted).toBe(false);

    required<HTMLButtonElement>(root, '#android-clear-query').click();
    expect(signal?.aborted).toBe(true);
    expect(shell.dataset.searchStep).toBe('home');
    expect(shell.dataset.searchState).toBe('idle');
    expect(importButton.closest('[hidden]')).toBeNull();
    expect(required(root, '.android-recent').closest('[hidden]')).toBeNull();
    expect(required(root, '.android-recent').textContent).toContain('1AON');
    expect(required<HTMLInputElement>(root, '#android-query').value).toBe('');
    expect(required<HTMLInputElement>(root, '#android-organism').value).toBe('Escherichia coli');
    expect(required(root, '.android-results').getAttribute('aria-busy')).toBe('false');
    expect(required(root, '.android-search-status').textContent).toBe('');
    expect(required<HTMLButtonElement>(root, '.android-load-more').hidden).toBe(true);

    pending.resolve(response([coli], { nextCursor: 'IGNORED-CURSOR', hasMore: true }));
    await flush();
    expect(shell.dataset.searchStep).toBe('home');
    expect(shell.dataset.searchState).toBe('idle');
    expect(candidates()).toEqual([]);
    expect(importButton.closest('[hidden]')).toBeNull();
    expect(required<HTMLButtonElement>(root, '.android-load-more').hidden).toBe(true);
    expect(mocks.searchProteins).toHaveBeenCalledOnce();
    expect(mocks.structuresForProtein).not.toHaveBeenCalled();
  });

  it('retrieves only a simple UniProt list until the user chooses an entry', async () => {
    await mount();
    expect(mocks.searchProteins).not.toHaveBeenCalled();
    expect(mocks.structuresForProtein).not.toHaveBeenCalled();
    await submit('groEL', 'Escherichia coli');
    expect(mocks.searchProteins).toHaveBeenCalledOnce();
    expect(mocks.searchProteins).toHaveBeenCalledWith('groEL', expect.objectContaining({ organism: 'Escherichia coli' }));
    expect(candidates()).toEqual([coli.accession, salmonella.accession]);
    const first = required(root, `.android-result[data-id="${coli.accession}"]`);
    expect(first.textContent).toContain('groEL');
    expect(first.textContent).toContain(coli.organism.name);
    expect(first.textContent).toContain(coli.accession);
    expect(root.querySelector('.android-reviewed')).toBeNull();
    expect(first.textContent).not.toContain('Reviewed');
    expect(mocks.structuresForProtein).not.toHaveBeenCalled();
    expect(mocks.search).not.toHaveBeenCalled();
    expect(mocks.structuresForArticle).not.toHaveBeenCalled();
    expect(root.querySelector('[data-kind="article"]')).toBeNull();
  });

  it('uses the exact selected species/accession and separates experimental structures from predictions', async () => {
    mocks.structuresForProtein.mockResolvedValue(response([salmonella], { structures: [
      { kind: 'structure', id: 'pdb:1aon', identifier: '1AON', title: 'Experimental fixture', source: 'pdb', organisms: [salmonella.organism], method: 'X-RAY DIFFRACTION', url: 'https://www.rcsb.org/structure/1AON' },
      { kind: 'structure', id: 'alphafold:AF-P0A6F6-F1', identifier: 'AF-P0A6F6-F1', title: 'Prediction fixture', source: 'alphafold', organisms: [salmonella.organism], url: 'https://alphafold.ebi.ac.uk/entry/AF-P0A6F6-F1' },
    ] }));
    await mount(); await submit(); choose(salmonella.accession); await flush();
    expect(mocks.structuresForProtein).toHaveBeenCalledOnce();
    expect(mocks.structuresForProtein.mock.calls[0]?.[0]).toBe(salmonella);
    expect(mocks.structuresForProtein.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    expect(candidates()).toEqual([]);
    const headings = [...root.querySelectorAll('.android-result-group > h2')].map(item => item.textContent ?? '');
    expect(headings.some(text => text.includes('PDB'))).toBe(true);
    expect(headings.some(text => text.includes('AlphaFold'))).toBe(true);
    expect(root.querySelectorAll('.android-result[data-kind="structure"]')).toHaveLength(2);
    expect(root.textContent).toContain(salmonella.accession);
    expect(root.querySelector('.android-reviewed')).toBeNull();
    expect(root.querySelector('.android-selected-protein')?.textContent).not.toContain('Reviewed');
    expect(app?.handleBack()).toBe(true);
    expect(candidates()).toEqual([coli.accession, salmonella.accession]);
    expect(mocks.searchProteins).toHaveBeenCalledOnce();
  });

  it('filters already loaded sources without another provider request or losing partial-result warnings', async () => {
    mocks.structuresForProtein.mockResolvedValue(response([coli], {
      state: 'partial', hasMore: true,
      structures: [
        { kind: 'structure', id: 'pdb:1aon', identifier: '1AON', title: 'First experimental fixture', source: 'pdb', organisms: [coli.organism], method: 'X-RAY DIFFRACTION', resolution: 3, url: 'https://www.rcsb.org/structure/1AON' },
        { kind: 'structure', id: 'pdb:7ywy', identifier: '7YWY', title: 'Second experimental fixture', source: 'pdb', organisms: [coli.organism], method: 'ELECTRON MICROSCOPY', resolution: 3.4, url: 'https://www.rcsb.org/structure/7YWY' },
        { kind: 'structure', id: 'alphafold:AF-P0A6F5-F1', identifier: 'AF-P0A6F5-F1', title: 'Predicted fixture', source: 'alphafold', organisms: [coli.organism], url: 'https://alphafold.ebi.ac.uk/entry/AF-P0A6F5-F1' },
      ],
      issues: [{ source: 'alphafold', message: 'Some models could not be retrieved', severity: 'warning' }],
    }));
    await mount(); await submit(); choose(coli.accession); await flush();
    const source = (value: string): HTMLButtonElement => required(root, `[data-source-filter="${value}"]`);
    expect(source('all').getAttribute('aria-pressed')).toBe('true');
    expect(source('all').textContent).toContain('3');
    expect(source('pdb').textContent).toContain('2');
    expect(source('alphafold').textContent).toContain('1');
    expect(visibleStructures()).toEqual(['1AON', '7YWY', 'AF-P0A6F5-F1']);
    source('alphafold').click();
    expect(source('alphafold').getAttribute('aria-pressed')).toBe('true');
    expect(source('all').getAttribute('aria-pressed')).toBe('false');
    expect(visibleStructures()).toEqual(['AF-P0A6F5-F1']);
    expect(root.querySelector('.android-search-issue')?.textContent).toContain('Some models could not be retrieved');
    expect(root.querySelector('.android-results-note')?.textContent).toContain('first available structures');
    source('pdb').click();
    expect(visibleStructures()).toEqual(['1AON', '7YWY']);
    source('all').click();
    expect(visibleStructures()).toEqual(['1AON', '7YWY', 'AF-P0A6F5-F1']);
    expect(required(root, '.android-app').dataset.searchState).toBe('partial');
    expect(mocks.searchProteins).toHaveBeenCalledOnce();
    expect(mocks.structuresForProtein).toHaveBeenCalledOnce();
  });

  it('restores the original candidates for editing without fetching them again', async () => {
    await mount(); await submit('groEL', 'Escherichia coli'); choose(coli.accession); await flush();
    const edit = required<HTMLButtonElement>(root, '#android-edit-search');
    expect(edit.closest('[hidden]')).toBeNull();
    edit.click(); await flush();
    expect(candidates()).toEqual([coli.accession, salmonella.accession]);
    expect(required<HTMLInputElement>(root, '#android-query').value).toBe('groEL');
    expect(required<HTMLInputElement>(root, '#android-organism').value).toBe('Escherichia coli');
    expect(mocks.searchProteins).toHaveBeenCalledOnce();
    expect(mocks.structuresForProtein).toHaveBeenCalledOnce();
  });

  it('appends a further UniProt page without duplicating entries', async () => {
    mocks.searchProteins.mockResolvedValueOnce(response([coli], { nextCursor: 'NEXT-CURSOR', hasMore: true, totalProteins: 2 }))
      .mockResolvedValueOnce(response([coli, salmonella], { totalProteins: 2 }));
    await mount(); await submit();
    required<HTMLButtonElement>(root, '.android-load-more').click(); await flush();
    expect(mocks.searchProteins).toHaveBeenLastCalledWith('groEL', expect.objectContaining({ cursor: 'NEXT-CURSOR' }));
    expect(candidates()).toEqual([coli.accession, salmonella.accession]);
    expect(root.querySelector<HTMLButtonElement>('.android-load-more')?.hidden ?? true).toBe(true);
    expect(mocks.structuresForProtein).not.toHaveBeenCalled();
  });

  it('reuses a successful selected-entry lookup when the user revisits it', async () => {
    await mount(); await submit(); choose(coli.accession); await flush();
    expect(mocks.structuresForProtein).toHaveBeenCalledOnce();
    expect(app?.handleBack()).toBe(true);
    choose(coli.accession); await flush();
    expect(mocks.structuresForProtein).toHaveBeenCalledOnce();
    expect(root.querySelector('.android-selected-protein')?.textContent).toContain(coli.accession);
    expect(candidates()).toEqual([]);
  });

  it('keeps the existing page and allows retrying the same cursor after a provider failure', async () => {
    mocks.searchProteins.mockResolvedValueOnce(response([coli], { nextCursor: 'RETRY-CURSOR', hasMore: true }))
      .mockResolvedValueOnce(response([], { state: 'unavailable', issues: [{ source: 'uniprot', message: 'Temporary service failure', severity: 'error' }] }))
      .mockResolvedValueOnce(response([salmonella]));
    await mount(); await submit();
    required<HTMLButtonElement>(root, '.android-load-more').click(); await flush();
    expect(candidates()).toEqual([coli.accession]);
    const retry = required<HTMLButtonElement>(root, '.android-load-more');
    expect(retry.hidden).toBe(false); expect(retry.disabled).toBe(false);
    expect(root.querySelector('.android-search-issue')?.textContent).toContain('Temporary service failure');
    retry.click(); await flush();
    expect(mocks.searchProteins).toHaveBeenLastCalledWith('groEL', expect.objectContaining({ cursor: 'RETRY-CURSOR' }));
    expect(candidates()).toEqual([coli.accession, salmonella.accession]);
  });

  it('does not replace a new query with an older response that arrives later', async () => {
    const old = deferred<SearchResponse>();
    mocks.searchProteins.mockReturnValueOnce(old.promise).mockResolvedValueOnce(response([salmonella], { query: 'second' }));
    await mount(); await submit('first'); await submit('second');
    expect(candidates()).toEqual([salmonella.accession]);
    old.resolve(response([coli], { query: 'first' })); await flush();
    expect(candidates()).toEqual([salmonella.accession]);
    expect(mocks.searchProteins).toHaveBeenCalledTimes(2);
  });

  it('Back cancels an outstanding structure lookup and keeps the original candidates', async () => {
    const pending = deferred<SearchResponse>();
    mocks.structuresForProtein.mockReturnValueOnce(pending.promise);
    await mount(); await submit(); choose(coli.accession); await flush();
    expect(app?.handleBack()).toBe(true);
    expect(candidates()).toEqual([coli.accession, salmonella.accession]);
    pending.resolve(response([coli], { structures: [
      { kind: 'structure', id: 'pdb:1aon', identifier: '1AON', title: 'Late experimental fixture', source: 'pdb', organisms: [coli.organism], url: 'https://www.rcsb.org/structure/1AON' },
    ] }));
    await flush();
    expect(candidates()).toEqual([coli.accession, salmonella.accession]);
    expect(root.querySelector('[data-kind="structure"]')).toBeNull();
  });
});
