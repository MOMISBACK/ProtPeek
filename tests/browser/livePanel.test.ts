// SPDX-License-Identifier: MPL-2.0
import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ACTIVATION_REFRESH_DELAY_MS, articlePageChangedMessage } from '../../src/browser/sidePanelSession';

function event<Args extends unknown[]>() {
  const listeners = new Set<(...args: Args) => void>();
  return {
    addListener(listener: (...args: Args) => void) { listeners.add(listener); },
    removeListener(listener: (...args: Args) => void) { listeners.delete(listener); },
    emit(...args: Args) { for (const listener of listeners) listener(...args); },
  };
}

function detections(id = '1crn') {
  return [{ id, displayId: id.toUpperCase(), type: 'pdb', format: 'legacy', sources: ['text'] }];
}

function tab(id: number, windowId = 1) {
  return { id, active: true, windowId, status: 'complete' };
}

function mockBrowser() {
  const onMessage = event<[unknown, { tab?: ReturnType<typeof tab> }]>();
  return {
    action: { onClicked: event<[ReturnType<typeof tab>]>() },
    contextMenus: { onClicked: event() },
    windows: { getCurrent: async () => ({ id: 1 }), onRemoved: event() },
    sidePanel: { open: vi.fn(async () => undefined) },
    runtime: {
      onMessage, onInstalled: event(),
      sendMessage: async (message: unknown) => { onMessage.emit(message, {}); },
    },
    tabs: {
      query: vi.fn(async () => [tab(11)]),
      get: vi.fn(async (id: number) => tab(id)),
      onActivated: event<[{ tabId: number; windowId: number }]>(),
      onUpdated: event<[number, { status?: string; url?: string }, ReturnType<typeof tab>]>(),
    },
    scripting: {
      executeScript: vi.fn(async () => [{ result: detections() }]),
    },
    storage: {
      local: { get: async () => ({}), set: async () => undefined },
      // Intentionally never fire onChanged. The stored result is already identical.
      onChanged: event<[unknown, string]>(),
      session: {
        get: vi.fn(async () => ({ 'protpeek.scan.1': { tabId: 11, structures: detections() } })),
        set: vi.fn(async () => undefined), remove: async () => undefined,
      },
    },
  };
}

describe('live panel and background scan delivery', () => {
  let api: ReturnType<typeof mockBrowser>;
  const flush = () => vi.advanceTimersByTimeAsync(0);
  const activate = (tabId: number, windowId = 1) => api.tabs.onActivated.emit({ tabId, windowId });
  const result = () => document.querySelector('.scan-result .result-id')?.textContent;
  const status = () => document.querySelector('.page-scan-status')?.textContent;
  const rescan = () => document.querySelector<HTMLButtonElement>('.page-view .scan-button')!.click();
  const close = () => window.dispatchEvent(new Event('pagehide'));
  async function mount() {
    await import('../../src/entrypoints/sidepanel/main');
    await flush();
  }

  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers();
    const { document, window } = parseHTML('<html><body><div id="app"></div></body></html>');
    vi.stubGlobal('document', document);
    vi.stubGlobal('window', window);
    vi.stubGlobal('location', { href: 'https://extension.example/sidepanel.html' });
    vi.stubGlobal('Event', window.Event);
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('defineBackground', (callback: () => void) => callback());
    api = mockBrowser();
    vi.doMock('wxt/browser', () => ({ browser: api }));
    await import('../../src/entrypoints/background');
  });

  afterEach(() => {
    close();
    vi.doUnmock('wxt/browser');
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('fetches a PDF only once across duplicate completions and page jumps, then refreshes on reload', async () => {
    const current = { ...tab(11), url: 'https://journal.test/article.pdf' };
    api.tabs.get.mockResolvedValue(current);
    api.scripting.executeScript.mockRejectedValue(new Error('protected reader'));
    const fetch = vi.fn(async () => new Response('', { status: 403 }));
    vi.stubGlobal('fetch', fetch);
    await mount();
    expect(status()).toContain('Open PDF');
    expect(fetch).toHaveBeenCalledOnce();
    api.tabs.onUpdated.emit(11, { status: 'complete', url: current.url }, current);
    current.url += '#page=2';
    api.tabs.onUpdated.emit(11, { status: 'complete', url: current.url }, current);
    await flush();
    expect(fetch).toHaveBeenCalledOnce();
    api.tabs.onUpdated.emit(11, { status: 'loading' }, current);
    api.tabs.onUpdated.emit(11, { status: 'complete' }, current);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('recognizes the protected Firefox reader on a URL without a PDF suffix', async () => {
    const current = { ...tab(11), url: 'https://journal.test/download', favIconUrl: 'chrome://global/skin/icons/pdf.svg' };
    api.tabs.get.mockResolvedValue(current);
    api.scripting.executeScript.mockRejectedValue(new Error('protected reader'));
    const fetch = vi.fn(async () => new Response('', { status: 403 }));
    vi.stubGlobal('fetch', fetch);
    await mount();
    expect(fetch).toHaveBeenCalledWith(current.url, expect.objectContaining({ credentials: 'omit' }));
  });

  it('uses the active tab URL, never a document-supplied link', async () => {
    const current = { ...tab(11), url: 'https://journal.test/document?id=23' };
    api.tabs.get.mockResolvedValue(current);
    const response = { protpeekPdf: true, url: 'https://unused.test/paper.pdf' };
    api.scripting.executeScript.mockResolvedValue([{ result: response as unknown as ReturnType<typeof detections> }]);
    const fetch = vi.fn(async () => new Response('', { status: 403 }));
    vi.stubGlobal('fetch', fetch);
    await mount();
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(current.url, expect.objectContaining({ redirect: 'error' }));
  });

  it('does not re-fetch after a change of document, even in the same tab', async () => {
    const previous = { ...tab(11), url: 'https://journal.test/article.pdf' };
    const next = { ...tab(11), url: 'https://journal.test/different.pdf' };
    api.tabs.get.mockResolvedValueOnce(previous).mockResolvedValue(next);
    api.scripting.executeScript.mockResolvedValue([{ result: [] }]);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await mount();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('renders the same A result after A → B → A inside 250 ms, without a storage event', async () => {
    await mount();
    expect(result()).toBe('1CRN');
    activate(22);
    expect(result()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(10);
    activate(11);
    await vi.advanceTimersByTimeAsync(ACTIVATION_REFRESH_DELAY_MS);
    expect(api.scripting.executeScript).toHaveBeenCalledTimes(2);
    expect(result()).toBe('1CRN');
    expect(api.storage.session.set).not.toHaveBeenCalled();
    api.storage.onChanged.emit({
      'protpeek.scan.1': { newValue: { tabId: 11, structures: detections('1aon') } },
    }, 'session');
    expect(result()).toBe('1CRN');
  });

  it('completes repeated empty manual scans without a storage event', async () => {
    api.scripting.executeScript.mockResolvedValue([{ result: [] }]);
    await mount();
    const empty = status();
    expect(empty).toContain('No ');
    rescan();
    await flush();
    expect(api.scripting.executeScript).toHaveBeenCalledTimes(2);
    expect(status()).toBe(empty);
    expect(document.querySelector<HTMLButtonElement>('.page-view .scan-button')?.disabled).toBe(false);
  });

  it('rejects a late response from the previous visit to the very same tab', async () => {
    const late = Promise.withResolvers<Array<{ result: ReturnType<typeof detections> }>>();
    api.scripting.executeScript.mockReturnValueOnce(late.promise);
    await mount();
    activate(22);
    activate(11);
    await vi.advanceTimersByTimeAsync(ACTIVATION_REFRESH_DELAY_MS);
    expect(result()).toBe('1CRN');
    late.resolve([{ result: detections('1aon') }]);
    await flush();
    expect(result()).toBe('1CRN');
  });

  it('refreshes on toolbar clicks only in the open panel of the target window', async () => {
    api.action.onClicked.emit(tab(11));
    await flush();
    expect(api.sidePanel.open).toHaveBeenCalledOnce();
    expect(api.scripting.executeScript).not.toHaveBeenCalled();
    await mount();
    activate(33, 2);
    api.action.onClicked.emit(tab(33, 2));
    await flush();
    expect(api.scripting.executeScript).toHaveBeenCalledOnce();
    api.action.onClicked.emit(tab(11));
    await flush();
    expect(api.scripting.executeScript).toHaveBeenCalledTimes(2);
    activate(22);
    close();
    api.runtime.onMessage.emit(articlePageChangedMessage(), { tab: tab(22) });
    api.action.onClicked.emit(tab(22));
    await vi.advanceTimersByTimeAsync(ACTIVATION_REFRESH_DELAY_MS);
    expect(api.scripting.executeScript).toHaveBeenCalledTimes(2);
  });

  it('coalesces activation with completion and refreshes subsequent SPA navigation', async () => {
    await mount();
    activate(22);
    api.tabs.onUpdated.emit(22, { status: 'complete' }, tab(22));
    await vi.advanceTimersByTimeAsync(ACTIVATION_REFRESH_DELAY_MS);
    expect(api.scripting.executeScript).toHaveBeenCalledTimes(2);
    api.scripting.executeScript.mockResolvedValue([{ result: detections('1aon') }]);
    api.tabs.onUpdated.emit(22, { url: 'https://example.test/next' }, tab(22));
    await flush();
    expect(api.scripting.executeScript).toHaveBeenCalledTimes(3);
    expect(result()).toBe('1AON');
  });

  it('recovers after the tab moved to another window before injection', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      api.tabs.get.mockResolvedValueOnce(tab(11, 2));
      await mount();
      expect(api.scripting.executeScript).not.toHaveBeenCalled();
      expect(status()).toContain('could not be scanned');
      rescan();
      await flush();
      expect(result()).toBe('1CRN');
    } finally { warn.mockRestore(); }
  });

  it('does not inject when the panel closes during active-tab verification', async () => {
    const get = Promise.withResolvers<ReturnType<typeof tab>>();
    api.tabs.get.mockReturnValueOnce(get.promise);
    await mount();
    expect(api.tabs.get).toHaveBeenCalledWith(11);
    close();
    get.resolve(tab(11));
    await flush();
    expect(api.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('does not request a scan when the panel closes during its initial query', async () => {
    const query = Promise.withResolvers<Array<ReturnType<typeof tab>>>();
    api.tabs.query.mockReturnValueOnce(query.promise);
    await mount();
    close();
    query.resolve([tab(11)]);
    await flush();
    expect(api.scripting.executeScript).not.toHaveBeenCalled();
  });
});
