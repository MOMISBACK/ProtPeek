// SPDX-License-Identifier: MPL-2.0
import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ScanPayload } from '../../src/browser/sessionPayloads';
import type { LoadedStructureData, ViewerLoadResult } from '../../src/structures/types';
import { StructureLoadError } from '../../src/structures/loaders/errors';
import type { ViewerEvents, StructureViewer } from '../../src/viewer/StructureViewer';

const mocks = vi.hoisted(() => ({
  createViewer: vi.fn<(events: ViewerEvents) => object>(),
  sessionGet: vi.fn<() => Promise<Record<string, unknown>>>(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  loadRemote: vi.fn<(id: string, signal: AbortSignal) => Promise<LoadedStructureData>>(),
  queryTabs: vi.fn<() => Promise<Array<{ id: number }>>>(),
  sendMessage: vi.fn<(message: unknown) => Promise<unknown>>(),
}));

vi.mock('wxt/browser', () => ({ browser: {
  storage: {
    local: { get: async () => ({}), set: async () => undefined },
    session: { get: mocks.sessionGet, remove: async () => undefined },
    onChanged: { addListener: mocks.addListener, removeListener: mocks.removeListener },
  },
  windows: { getCurrent: async () => ({ id: 1 }) },
  tabs: { query: mocks.queryTabs },
  runtime: { sendMessage: mocks.sendMessage },
} }));

vi.mock('../../src/viewer/LazyStructureViewer', () => ({
  LazyStructureViewer: class {
    constructor(_container: HTMLElement, events: ViewerEvents) { return mocks.createViewer(events); }
  },
}));

vi.mock('../../src/structures/loaders/rcsb', () => ({
  loadRcsbStructure: mocks.loadRemote,
}));

import { ProtPeekApp } from '../../src/ui/ProtPeekApp';
import { ANDROID_BETA_URL } from '../../src/ui/feedback';

const scan: ScanPayload = {
  tabId: 11,
  structures: [{
    id: '1crn', displayId: '1CRN', type: 'pdb', format: 'legacy', sources: ['text'],
  }],
};

const loaded: LoadedStructureData = {
  data: 'ATOM', format: 'pdb', isBinary: false, label: '1CRN',
  source: { kind: 'pdb', id: '1crn' },
};

const result: ViewerLoadResult = {
  metadata: {
    atomCount: 1,
    chains: [{
      authId: 'A', labelId: 'A', entityId: '1', entityDescription: 'Protein',
      polymerType: 'polypeptide(L)',
      residues: [{
        chainId: 'A', authNumber: 1, labelNumber: 1, code: 'A', compId: 'ALA',
        insertionCode: '', isObserved: true,
      }],
    }],
    ligands: [], source: loaded.source,
  },
  timings: { totalMs: 1 },
};

function required<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (found === null) throw new Error(`Missing element: ${selector}`);
  return found;
}

function key(target: EventTarget, value: string): Event {
  const event = new Event('keydown', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'key', { value });
  target.dispatchEvent(event);
  return event;
}

function flushActions(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

describe('ProtPeekApp navigation and viewer controls', () => {
  let app: ProtPeekApp | undefined;
  let prepare: ReturnType<typeof vi.fn<() => Promise<void>>>;
  let renderModel: ReturnType<typeof vi.fn<() => Promise<ViewerLoadResult>>>;
  let exportImage: ReturnType<typeof vi.fn<StructureViewer['exportCurrentImage']>>;
  let root: HTMLElement;
  let autoRotate: ReturnType<typeof vi.fn<(enabled: boolean) => void>>;
  let resetCamera: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    vi.clearAllMocks();
    const { document, window } = parseHTML('<!doctype html><html><body><div id="app"></div></body></html>');
    vi.stubGlobal('document', document);
    vi.stubGlobal('window', window);
    vi.stubGlobal('location', { href: 'https://extension.example/sidepanel.html' });
    vi.stubGlobal('Event', window.Event);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
    vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} });
    root = required(document, '#app');
    autoRotate = vi.fn<(enabled: boolean) => void>();
    resetCamera = vi.fn<() => void>();
    prepare = vi.fn(async () => undefined);
    renderModel = vi.fn(async () => result);
    exportImage = vi.fn<StructureViewer['exportCurrentImage']>(async () => ({
      filename: '1crn.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    }));
    const currentViewer = {
      setAutoRotate: autoRotate, cancelCurrentTask: vi.fn(), resetCamera,
      exportCurrentStructure: () => ({ filename: '1crn.cif', mimeType: 'chemical/x-cif', text: 'data_1crn\n' }),
      exportCurrentImage: exportImage,
    } as unknown as StructureViewer;
    const fakeViewer = {
      prepare, load: renderModel,
      withViewer: vi.fn(async (operation: (viewer: StructureViewer) => void | Promise<void>) => {
        await operation(currentViewer);
      }),
      setBackground: vi.fn(async () => undefined),
      resize: vi.fn(), dispose: vi.fn(),
    };
    mocks.createViewer.mockReturnValue(fakeViewer);
    mocks.sessionGet.mockResolvedValue({ 'protpeek.scan.1': scan });
    mocks.loadRemote.mockResolvedValue(loaded);
    mocks.queryTabs.mockResolvedValue([]);
    mocks.sendMessage.mockResolvedValue({ refreshed: false });
  });

  afterEach(() => {
    app?.dispose();
    app = undefined;
    vi.unstubAllGlobals();
  });

  async function mount(loadStructure = false, options: ConstructorParameters<typeof ProtPeekApp>[1] = {}): Promise<void> {
    if (loadStructure) mocks.sessionGet.mockResolvedValue({
      'protpeek.scan.1': scan, 'protpeek.load.1': { identifier: '1CRN' },
    });
    app = new ProtPeekApp(root, options);
    await app.initialize();
    await flushActions();
  }

  it('keeps Article/Open/Structure in the header, Android beta in the footer, and avoids stale article counts', async () => {
    await mount();
    const tabs = [...root.querySelectorAll('.topbar [role="tab"]')];
    expect(tabs.map(tab => tab.id)).toEqual(['page-tab', 'open-tab', 'structure-tab']);
    const feedback = required<HTMLAnchorElement>(root, '.app-footer .feedback-link');
    expect(feedback.textContent).toBe('Join Android Beta');
    expect(feedback.href).toBe(ANDROID_BETA_URL);
    expect(root.querySelectorAll('.app-footer a')).toHaveLength(1);
    expect(root.querySelector('.share-link')).toBeNull();
    expect(required<HTMLButtonElement>(root, '#structure-tab').disabled).toBe(true);
    const badge = required<HTMLElement>(root, '.structure-count');
    expect(badge.textContent).toBe('1');
    expect(badge.getAttribute('aria-label')).toBe('1 identifier detected');
    expect(required(root, '.results-heading').textContent).toBe('1 IDENTIFIER DETECTED');
    expect(badge.hidden).toBe(false);

    app?.activateArticleTab(22);
    expect(badge.hidden).toBe(true);
    const callback = mocks.addListener.mock.calls[0]?.[0] as
      ((changes: Record<string, { newValue: unknown }>, area: string) => void) | undefined;
    if (callback === undefined) throw new Error('Missing storage listener');
    callback({ 'protpeek.scan.1': { newValue: scan } }, 'session');
    expect(badge.hidden).toBe(true);
    callback({ 'protpeek.scan.1': { newValue: { ...scan, tabId: 22 } } }, 'session');
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe('1');
  });

  function choosePdf(file: File): void {
    const input = required<HTMLInputElement>(root, 'input.pdf-file-input');
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change'));
  }

  function dropPdf(file: File, target = '#page-panel'): void {
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: { files: [file] } });
    required(root, target).dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
  }

  const pdf = new File(['%PDF-test'], 'article.PDF');
  const pdfScan: ScanPayload = { ...scan, tabId: -1 };

  it('keeps the PDF picker out of hosts that do not request it', async () => {
    await mount();
    expect(root.querySelector('.open-pdf-button')).toBeNull();
    expect(root.querySelector('.pdf-file-input')).toBeNull();
    expect(app?.readingLocalPdf).toBe(false);
  });

  it('pins a local PDF to its tab and opens only the identifier displayed in each control', async () => {
    const scanArticle = vi.fn(async () => scan);
    const pending = Promise.withResolvers<ScanPayload>();
    const scanPdfFile = vi.fn<(file: File, current: () => boolean) => Promise<ScanPayload>>(() => pending.promise);
    await mount(false, { scanArticle, scanPdfFile });
    await app?.refreshArticleTab(11, 1);
    expect(required(root, '.page-heading .open-pdf-button').textContent).toBe('Open PDF');
    expect(required<HTMLInputElement>(root, 'input[type=file]').accept).toContain('.cif');
    expect(required<HTMLInputElement>(root, '.pdf-file-input').accept).toContain('.pdf');
    choosePdf(pdf);
    expect(app?.readingLocalPdf).toBe(true);
    expect(required(root, '.page-scan-status').textContent).toBe('Scanning PDF…');
    expect(required(root, '.page-heading .page-section-title').textContent).toBe(pdf.name);
    expect(root.querySelector('.scan-result')).toBeNull();
    expect(root.querySelector('.viewer-detected-chip')).toBeNull();
    expect(scanPdfFile).toHaveBeenCalledWith(pdf, expect.any(Function));
    await app?.refreshArticleTab(11, 1);
    expect(scanPdfFile.mock.calls[0]?.[1]()).toBe(true);
    pending.resolve({ tabId: -1, structures: [
      { id: '7ywy', displayId: '4XYZ', type: 'pdb', format: 'legacy', sources: ['text'] },
      { id: 'not-an-id', displayId: 'NOT-AN-ID', type: 'pdb', format: 'legacy', sources: ['text'] },
    ] });
    await flushActions();
    await app?.refreshArticleTab(11, 1);
    expect(scanArticle).toHaveBeenCalledOnce();
    expect(app?.activeArticleTabId).toBe(11);
    expect(app?.readingLocalPdf).toBe(true);
    expect(required(root, '.structure-count').textContent).toBe('1');
    expect(required(root, '.viewer-detected-label').textContent).toBe('PDF');
    for (const selector of ['.scan-result', '.viewer-detected-chip']) {
      const action = required<HTMLButtonElement>(root, selector);
      expect(action.getAttribute('aria-label')).toBe('Open 7YWY');
      action.click();
      await flushActions();
      expect(mocks.loadRemote).toHaveBeenLastCalledWith('7ywy', expect.any(AbortSignal));
    }
  });

  it('can drop a PDF before the first active-tab callback and switch back to the current page', async () => {
    mocks.queryTabs.mockResolvedValue([{ id: 11 }]);
    const scanPdfFile = vi.fn(async () => pdfScan);
    const scanArticle = vi.fn(async () => ({ tabId: 11, structures: [] }));
    await mount(false, { scanArticle, scanPdfFile });
    dropPdf(pdf);
    await flushActions();
    expect(app?.activeArticleTabId).toBe(11);
    expect(scanPdfFile).toHaveBeenCalledOnce();
    expect(required(root, '.result-id').textContent).toBe('1CRN');
    const refresh = required<HTMLButtonElement>(root, '.page-view .scan-button');
    expect(refresh.getAttribute('aria-label')).toBe('Scan the current page instead');
    refresh.click();
    await flushActions();
    expect(scanArticle).toHaveBeenCalledOnce();
    expect(app?.readingLocalPdf).toBe(false);
    expect(root.querySelector('.scan-result')).toBeNull();
    expect(required(root, '.page-heading .page-section-title').textContent).toBe('THIS PAGE');
  });

  it('accepts a drop on the Article tab from the Open section without loading a molecular file', async () => {
    await mount(false, { scanPdfFile: async () => pdfScan });
    app?.activateArticleTab(11);
    required<HTMLButtonElement>(root, '#open-tab').click();
    dropPdf(pdf, '#page-tab');
    await flushActions();
    expect(required(root, '#page-tab').getAttribute('aria-selected')).toBe('true');
    expect(required(root, '.result-id').textContent).toBe('1CRN');
    expect(renderModel).not.toHaveBeenCalled();
  });

  it('ignores a delayed web scan and a superseded PDF scan', async () => {
    const page = Promise.withResolvers<ScanPayload>();
    const first = Promise.withResolvers<ScanPayload>();
    const scanPdfFile = vi.fn<(file: File, current: () => boolean) => Promise<ScanPayload>>()
      .mockReturnValueOnce(first.promise).mockResolvedValueOnce({ tabId: -1, structures: [] });
    const onScanInvalidated = vi.fn();
    await mount(false, { scanArticle: () => page.promise, scanPdfFile, onScanInvalidated });
    const original = app?.refreshArticleTab(11, 1);
    choosePdf(pdf);
    onScanInvalidated.mockClear();
    dropPdf(new File(['%PDF-new'], 'replacement.pdf'));
    expect(onScanInvalidated).toHaveBeenCalledOnce();
    expect(scanPdfFile.mock.calls[0]?.[1]()).toBe(false);
    first.resolve(pdfScan);
    page.resolve(scan);
    await original;
    await flushActions();
    expect(required(root, '.page-scan-status').textContent).toBe('No identifiers detected in this PDF.');
    expect(root.querySelector('.scan-result')).toBeNull();
    expect(app?.readingLocalPdf).toBe(true);
  });

  it.each(['tab', 'navigation', 'dispose', 'rescan'])('invalidates a pending PDF on %s', async reason => {
    const pending = Promise.withResolvers<ScanPayload>();
    const scanPdfFile = vi.fn<(file: File, current: () => boolean) => Promise<ScanPayload>>(() => pending.promise);
    const onScanInvalidated = vi.fn();
    mocks.queryTabs.mockResolvedValue([{ id: 11 }]);
    await mount(false, { scanPdfFile, onScanInvalidated, scanArticle: async () => ({ tabId: 11, structures: [] }) });
    app?.activateArticleTab(11);
    choosePdf(pdf);
    onScanInvalidated.mockClear();
    if (reason === 'tab') app?.activateArticleTab(22);
    else if (reason === 'navigation') app?.activateArticleTab(11, true);
    else if (reason === 'dispose') app?.dispose();
    else required<HTMLButtonElement>(root, '.page-view .scan-button').click();
    expect(scanPdfFile.mock.calls[0]?.[1]()).toBe(false);
    expect(onScanInvalidated).toHaveBeenCalledOnce();
    expect(app?.readingLocalPdf).toBe(false);
    pending.resolve(pdfScan);
    await flushActions();
    expect(root.querySelector('.scan-result')).toBeNull();
    expect(root.querySelector('.viewer-detected-chip')).toBeNull();
  });

  it('handles invalid, empty, unreadable and protected PDFs without exposing stale results', async () => {
    const scanPdfFile = vi.fn<() => Promise<ScanPayload>>()
      .mockRejectedValueOnce(new Error('Internal error details'))
      .mockResolvedValueOnce({ ...pdfScan, error: 'This PDF is password protected.' });
    await mount(false, { scanPdfFile });
    app?.activateArticleTab(11);
    dropPdf(new File(['123'], 'structure.pdb'));
    expect(required(root, '.page-scan-status').textContent).toBe('Choose a PDF file.');
    choosePdf(new File([], 'empty.pdf'));
    expect(required(root, '.page-scan-status').textContent).toBe('This PDF is empty.');
    expect(scanPdfFile).not.toHaveBeenCalled();
    choosePdf(pdf);
    await flushActions();
    expect(required(root, '.page-scan-status').textContent).toBe('Could not read this PDF. Try another file.');
    choosePdf(pdf);
    await flushActions();
    expect(required(root, '.page-scan-status').textContent).toBe('This PDF is password protected.');
    expect(root.querySelector('.scan-result')).toBeNull();
    expect(required<HTMLElement>(root, '.viewer-detected-bar').hidden).toBe(true);
  });

  it('uses a single public Android beta link when a host configures its footer', async () => {
    await mount(false, { sharePageUrl: ANDROID_BETA_URL });
    const feedback = required<HTMLAnchorElement>(root, '.feedback-link');
    expect(feedback.textContent).toBe('Join Android Beta');
    expect(feedback.href).toBe(ANDROID_BETA_URL);
    expect(root.querySelectorAll('.app-footer a')).toHaveLength(1);
    expect(feedback.childElementCount).toBe(0);
    expect(feedback.target).toBe('_blank');
    expect(feedback.rel).toBe('noopener noreferrer');
  });

  it('opens the Android beta group through the native host callback', async () => {
    const share = vi.fn();
    await mount(false, {
      sharePageUrl: ANDROID_BETA_URL,
      openSharePage: share,
    });
    const link = required<HTMLAnchorElement>(root, '.feedback-link');
    expect(link.href).toBe(ANDROID_BETA_URL);
    expect(root.querySelectorAll('.app-footer a')).toHaveLength(1);
    link.click();
    expect(share).toHaveBeenCalledOnce();
  });

  it('keeps Reset view accessible as an icon and preserves its camera action', async () => {
    await mount(true);
    const reset = required<HTMLButtonElement>(root, '.reset-view-button');
    expect(reset.textContent).toBe('');
    expect(reset.querySelector('svg')).not.toBeNull();
    expect(reset.getAttribute('aria-label')).toBe('Reset view');
    expect(reset.title).toBe('Reset view');
    reset.click();
    await flushActions();
    expect(resetCamera).toHaveBeenCalledOnce();
  });

  it('accepts a manual rescan of the queried tab after a missed activation event', async () => {
    await mount();
    // The browser's actual active tab has changed, but its activation event was missed.
    app?.activateArticleTab(11);
    mocks.queryTabs.mockResolvedValue([{ id: 22 }]);
    const callback = mocks.addListener.mock.calls[0]?.[0] as
      ((changes: Record<string, { newValue: unknown }>, area: string) => void) | undefined;
    if (callback === undefined) throw new Error('Missing storage listener');
    mocks.sendMessage.mockImplementation(async () => {
      callback({ 'protpeek.scan.1': { newValue: { ...scan, tabId: 22 } } }, 'session');
      return { refreshed: true };
    });

    required<HTMLButtonElement>(root, '.page-view .scan-button').click();
    await flushActions();

    expect(mocks.sendMessage).toHaveBeenCalledWith({
      tabId: 22, windowId: 1, type: 'protpeek-side-panel-tab-activated',
    });
    const badge = required<HTMLElement>(root, '.structure-count');
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe('1');
    expect(required<HTMLElement>(root, '.page-results').hidden).toBe(false);
  });

  it('enables controls after a successful load and stops queued auto rotation on navigation', async () => {
    await mount(true);
    const rotate = required<HTMLButtonElement>(root, '.auto-rotate-button');
    expect(rotate.hidden).toBe(false);
    expect(rotate.disabled).toBe(false);
    autoRotate.mockClear();
    rotate.click();
    expect(rotate.getAttribute('aria-pressed')).toBe('true');
    // Navigate immediately, before the queued enable operation runs.
    required<HTMLButtonElement>(root, '#page-tab').click();
    await flushActions();
    expect(autoRotate.mock.calls.map(call => call[0])).toEqual([true, false]);
    expect(rotate.getAttribute('aria-pressed')).toBe('false');
    expect(required(root, '#page-tab').getAttribute('aria-selected')).toBe('true');
    expect(required<HTMLElement>(root, '#structure-panel').hidden).toBe(true);

    required<HTMLButtonElement>(root, '#structure-tab').click();
    expect(rotate.getAttribute('aria-pressed')).toBe('false');
    expect(required<HTMLElement>(root, '#structure-panel').hidden).toBe(false);
  });

  it('delegates structure and PNG exports to optional native host callbacks', async () => {
    const saveStructure = vi.fn(async () => undefined), saveImage = vi.fn(async () => undefined);
    await mount(true, { saveStructure, saveImage });
    const objectURL = vi.spyOn(URL, 'createObjectURL');
    required<HTMLButtonElement>(root, '.download-button').click();
    await flushActions();
    expect(saveStructure).toHaveBeenCalledWith({
      filename: '1crn.cif', mimeType: 'chemical/x-cif', text: 'data_1crn\n',
    });
    expect(objectURL).not.toHaveBeenCalled();
    required<HTMLButtonElement>(root, '.image-button').click();
    await flushActions();
    expect(saveImage).toHaveBeenCalledWith({
      filename: '1crn.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    });
    expect(required<HTMLButtonElement>(root, '.download-button').disabled).toBe(false);
    expect(required<HTMLButtonElement>(root, '.image-button').disabled).toBe(false);
    objectURL.mockRestore();
  });

  it('reports a browser export failure and lets the user retry the visible subset', async () => {
    await mount(true);
    const download = required<HTMLButtonElement>(root, '.download-button');
    expect(download.getAttribute('aria-label')).toBe('Export visible structure as PDBx/mmCIF');
    const objectURL = vi.spyOn(URL, 'createObjectURL').mockImplementationOnce(() => {
      throw new Error('URL unavailable');
    });
    try {
      download.click();
      await flushActions();
      expect(required(root, '.error-box').textContent).toContain('The structure could not be saved');
      expectExportsBlocked(false);
    } finally {
      objectURL.mockRestore();
    }
  });

  it('shows native save failures and restores the export controls', async () => {
    await mount(true, { saveImage: vi.fn(async () => { throw new Error('Disk full'); }) });
    required<HTMLButtonElement>(root, '.image-button').click();
    await flushActions();
    expect(required<HTMLElement>(root, '.error-box').hidden).toBe(false);
    expect(required(root, '.error-box').textContent).toContain('The image could not be saved');
    expect(required<HTMLButtonElement>(root, '.image-button').disabled).toBe(false);
  });

  function open(identifier: string): void {
    required<HTMLButtonElement>(root, '#open-tab').click();
    required<HTMLInputElement>(root, '.identifier-input').value = identifier;
    required(root, '.identifier-form').dispatchEvent(new Event('submit', { cancelable: true }));
  }

  function expectExportsBlocked(blocked: boolean): void {
    for (const selector of ['.download-button', '.image-button']) {
      expect(required<HTMLButtonElement>(root, selector).disabled).toBe(blocked);
    }
  }

  it('requires an explicit choice before exporting the previous structure after a failed replacement', async () => {
    const saveStructure = vi.fn(async () => undefined);
    await mount(true, { saveStructure });
    mocks.loadRemote.mockRejectedValueOnce(new StructureLoadError('not-found', '404'));
    open('9ZZZ');
    await flushActions();
    const error = required(root, '.error-box');
    expect(required(root, '.load-status').textContent).toBe('');
    expect(error.textContent).toContain('Could not open 9ZZZ');
    expect(error.textContent).toContain('Still showing 1CRN');
    expect(required(root, '.scan-result').getAttribute('aria-current')).toBe('true');
    expect(required<HTMLElement>(root, '.status-line button').hidden).toBe(true);
    expectExportsBlocked(true);
    required<HTMLButtonElement>(root, '.download-button').click();
    await flushActions();
    expect(saveStructure).not.toHaveBeenCalled();
    required<HTMLButtonElement>(error, '.keep-button').click();
    expect(error.hidden).toBe(true);
    expectExportsBlocked(false);
    required<HTMLButtonElement>(root, '.download-button').click();
    await flushActions();
    expect(saveStructure).toHaveBeenCalledOnce();
  });

  it('clears the stale selection and hides partial geometry if the new render fails, then supports retry', async () => {
    await mount(true);
    renderModel.mockRejectedValueOnce(new StructureLoadError('invalid-file', 'parse failed'));
    open('2CRN');
    await flushActions();
    expect(required(root, '.load-status').textContent).toBe('');
    expect(required(root, '.error-box').textContent).not.toContain('Still showing');
    expect(required(root, '.scan-result').hasAttribute('aria-current')).toBe(false);
    expect(required<HTMLElement>(root, '.keep-button').hidden).toBe(true);
    expect(required<HTMLElement>(root, '.viewer-host').style.visibility).toBe('hidden');
    expectExportsBlocked(true);
    mocks.loadRemote.mockResolvedValueOnce({ ...loaded, label: '2CRN' });
    required<HTMLButtonElement>(root, '.error-box button').click();
    await flushActions();
    expect(required(root, '#structure-tab').title).toBe('Showing 2CRN');
    expect(required<HTMLElement>(root, '.error-box').hidden).toBe(true);
    expectExportsBlocked(false);
  });

  it('clears a cancelled download and ignores a late completion without replacing the active model', async () => {
    await mount(true);
    const pending = Promise.withResolvers<LoadedStructureData>();
    mocks.loadRemote.mockReturnValueOnce(pending.promise);
    open('2CRN');
    expectExportsBlocked(true);
    required<HTMLButtonElement>(root, '.status-line button').click();
    pending.resolve({ ...loaded, label: '2CRN' });
    await flushActions();
    expect(renderModel).toHaveBeenCalledOnce();
    expect(required(root, '.load-status').textContent).toBe('');
    expect(required(root, '#structure-tab').title).toBe('Showing 1CRN');
    expectExportsBlocked(false);
  });

  it('returns to Open when the first load is cancelled during rendering', async () => {
    await mount();
    const pending = Promise.withResolvers<ViewerLoadResult>();
    renderModel.mockReturnValueOnce(pending.promise);
    open('1CRN');
    await flushActions();
    expect(renderModel).toHaveBeenCalledOnce();
    required<HTMLButtonElement>(root, '.status-line button').click();
    pending.resolve(result);
    await flushActions();
    expect(required(root, '#open-tab').getAttribute('aria-selected')).toBe('true');
    expect(required<HTMLButtonElement>(root, '#structure-tab').disabled).toBe(true);
    expect(required(root, '.load-status').textContent).toBe('');
    expectExportsBlocked(true);
  });

  it('stops acquisition on WebGL initialization failure and leaves a usable retry', async () => {
    prepare.mockRejectedValueOnce(new StructureLoadError('webgl-unavailable', 'WebGL'));
    mocks.loadRemote.mockImplementationOnce((_id, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')));
    }));
    await mount(true);
    expect(mocks.loadRemote.mock.calls[0]?.[1].aborted).toBe(true);
    expect(required(root, '.error-box').textContent).toContain('WebGL is unavailable');
    expect(required(root, '.load-status').textContent).toBe('');
    expect(required<HTMLButtonElement>(root, '#open-tab').disabled).toBe(false);
    expectExportsBlocked(true);
    required<HTMLButtonElement>(root, '.error-box button').click();
    await flushActions();
    expectExportsBlocked(false);
  });

  it('blocks exports on context loss and recovers without discarding a failed replacement', async () => {
    await mount(true);
    const events = mocks.createViewer.mock.calls[0]?.[0];
    events?.onContextLost?.();
    expectExportsBlocked(true);
    expect(required(root, '.error-box').textContent).toContain('WebGL');
    events?.onContextRestored?.();
    expectExportsBlocked(false);
    mocks.loadRemote.mockRejectedValueOnce(new StructureLoadError('network', 'Unavailable'));
    open('9ZZZ');
    await flushActions();
    events?.onContextLost?.();
    events?.onContextRestored?.();
    expectExportsBlocked(true);
    expect(required(root, '.error-box').textContent).toContain('Still showing 1CRN');
  });

  it('discards an in-flight PNG after a replacement request even when that replacement fails', async () => {
    const saveImage = vi.fn(async () => undefined);
    await mount(true, { saveImage });
    const pending = Promise.withResolvers<Awaited<ReturnType<StructureViewer['exportCurrentImage']>>>();
    exportImage.mockReturnValueOnce(pending.promise);
    required<HTMLButtonElement>(root, '.image-button').click();
    await flushActions();
    mocks.loadRemote.mockRejectedValueOnce(new StructureLoadError('not-found', 'Unavailable'));
    open('9ZZZ');
    await flushActions();
    pending.resolve({ filename: 'old.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,AAAA' });
    await flushActions();
    expect(saveImage).not.toHaveBeenCalled();
    expectExportsBlocked(true);
    expect(required(root, '.error-box').textContent).toContain('Still showing 1CRN');
  });

  it('expands reversibly, isolates background controls, and restores them on Escape', async () => {
    await mount(true);
    const expand = required<HTMLButtonElement>(root, '.expand-button');
    const frame = required(root, '.viewer-frame');
    const header = required<HTMLElement>(root, '.topbar');
    const footer = required<HTMLElement>(root, '.app-footer');
    const inspector = required<HTMLElement>(root, '.inspector');
    expect(expand.disabled).toBe(false);
    expand.click();
    expect(frame.classList.contains('is-expanded')).toBe(true);
    expect(expand.getAttribute('aria-label')).toBe('Collapse viewer');
    expect(expand.getAttribute('aria-pressed')).toBe('true');
    expect([header.inert, footer.inert, inspector.inert]).toEqual([true, true, true]);

    const escape = key(document, 'Escape');
    expect(escape.defaultPrevented).toBe(true);
    expect(frame.classList.contains('is-expanded')).toBe(false);
    expect(expand.getAttribute('aria-label')).toBe('Expand viewer');
    expect(expand.getAttribute('aria-pressed')).toBe('false');
    expect([header.inert, footer.inert, inspector.inert]).toEqual([false, false, false]);

    expand.click();
    expand.click();
    expect(frame.classList.contains('is-expanded')).toBe(false);
    expect(header.inert).toBe(false);
  });
});
