// SPDX-License-Identifier: MPL-2.0
import { parseHTML } from 'linkedom';
import { afterEach, describe, expect, it, vi } from 'vitest';

type ReaderHandler = (event: {
  reader: { itemID: number };
  doc: Document;
  params: { annotation: { text: string } };
  append(element: HTMLElement): void;
}) => void;

function readerDocument() {
  const { document } = parseHTML('<html><body></body></html>');
  const add = vi.fn<(type: string, listener: EventListener) => void>();
  const remove = vi.fn<(type: string, listener: EventListener) => void>();
  Object.defineProperty(document, 'defaultView', {
    value: { addEventListener: add, removeEventListener: remove },
  });
  return { document, add, remove };
}

async function startPlugin() {
  vi.resetModules();
  const handlers = new Map<string, ReaderHandler>();
  const plugin = globalThis as unknown as {
    startup(options: { rootURI: string }): Promise<void>;
    shutdown(): void;
  };
  const registry = { registerChrome: () => ({ destruct: vi.fn() }) };
  vi.stubGlobal('Cc', { '@mozilla.org/addons/addon-manager-startup;1': { getService: () => registry } });
  vi.stubGlobal('Ci', {});
  vi.stubGlobal('Services', { io: { newURI: (uri: string) => uri } });
  vi.stubGlobal('Zotero', {
    initializationPromise: Promise.resolve(),
    getMainWindows: () => [],
    Reader: {
      registerEventListener: (key: string, handler: ReaderHandler) => handlers.set(key, handler),
      unregisterEventListener: (key: string) => handlers.delete(key),
    },
    ItemPaneManager: { registerSection: () => 'section', unregisterSection: vi.fn() },
  });
  for (const hook of ['startup', 'shutdown', 'install', 'uninstall', 'onMainWindowLoad', 'onMainWindowUnload']) {
    vi.stubGlobal(hook, undefined);
  }
  await import('../../src/zotero/bootstrap');
  await plugin.startup({ rootURI: 'chrome://protpeek/content/' });
  const render = (doc: Document, type = 'renderTextSelectionPopup') => {
    const handler = handlers.get(type);
    if (!handler) throw new Error('Missing reader event');
    handler({
      reader: { itemID: 8 }, doc, params: { annotation: { text: '7YWY' } },
      append(element) { doc.body.append(element); },
    });
  };
  return { render, handlers, shutdown: () => plugin.shutdown() };
}

describe('Zotero control lifecycle', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses one listener for 1,000 transient menus and removes only plugin controls at shutdown', async () => {
    const { render, shutdown, handlers } = await startPlugin();
    const { document, add, remove } = readerDocument();
    for (let i = 0; i < 1_000; i++) {
      render(document);
      document.body.replaceChildren();
    }
    const foreign = document.createElement('button');
    foreign.setAttribute('data-protpeek-control', '');
    document.body.append(foreign);
    render(document, 'renderToolbar');
    render(document);
    expect(document.querySelectorAll('button')).toHaveLength(3);
    expect(add.mock.calls.filter(([name]) => name === 'pagehide')).toHaveLength(1);
    shutdown();
    expect(remove.mock.calls.filter(([name]) => name === 'pagehide')).toHaveLength(1);
    expect(Array.from(document.querySelectorAll('button'))).toEqual([foreign]);
    expect(handlers.size).toBe(0);
  });

  it('releases only the document leaving the reader and preserves cached documents', async () => {
    const { render, shutdown } = await startPlugin();
    const first = readerDocument();
    const second = readerDocument();
    render(first.document);
    render(second.document);
    const handler = first.add.mock.calls.find(([name]) => name === 'pagehide')?.[1];
    if (!handler) throw new Error('Missing pagehide listener');
    handler({ target: first.document, persisted: true } as unknown as PageTransitionEvent);
    expect(first.document.querySelector('button')).not.toBeNull();
    handler({ target: first.document, persisted: false } as unknown as PageTransitionEvent);
    expect(first.document.querySelector('button')).toBeNull();
    expect(second.document.querySelector('button')).not.toBeNull();
    shutdown();
    expect(second.document.querySelector('button')).toBeNull();
  });
});
