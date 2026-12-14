// SPDX-License-Identifier: MPL-2.0
import readerToolbarIcon from '../../public/icon-toolbar-16.png?inline';
import readerToolbarIconHighDpi from '../../public/icon-toolbar-32.png?inline';
import { identifierFromContextMenuSelection } from '../extension/contextMenuSelection';
import { parseStructureIdentifier } from '../structures/identifiers';
import { ANDROID_BETA_URL } from '../ui/feedback';
import { resolveArticleAttachment, scanZoteroArticle, isSupportedAttachment } from './article';
import { snapshotHtmlLinks } from './htmlLinks';
import { createZoteroExportActions } from './nativeExport';
import type { ZoteroFilePicker } from './nativeExport';
import { createZoteroBackgroundPreference } from './viewerBackgroundPreference';
import type { ZoteroPreferenceHost } from './viewerBackgroundPreference';
import type { ZoteroArticleHost, ZoteroItem, ZoteroPanelBridge } from './types';

interface ZoteroWindow extends Window {
  openDialog(url: string, name: string, features: string, argument: ZoteroPanelBridge): Window;
  Zotero_Tabs?: { selectedID: string };
  ZoteroPane?: { getSelectedItems(): ZoteroItem[] };
}
interface ReaderEvent {
  reader: { itemID: number };
  doc: Document;
  params: { annotation?: { text?: string } };
  append(this: void, element: HTMLElement): void;
}
interface PaneEvent {
  doc: Document;
  body: HTMLElement;
  item?: ZoteroItem;
  setEnabled(this: void, enabled: boolean): void;
}
interface ZoteroPluginHost extends ZoteroArticleHost {
  Prefs: ZoteroPreferenceHost;
  initializationPromise: Promise<void>;
  getMainWindow(): ZoteroWindow | undefined;
  getMainWindows(): ZoteroWindow[];
  launchURL(url: string): void;
  logError(error: unknown): void;
  Reader: {
    getByTabID(id: string): { itemID: number } | undefined;
    registerEventListener(type: string, handler: (event: ReaderEvent) => void, id: string): void;
    unregisterEventListener(type: string, handler: (event: ReaderEvent) => void): void;
  };
  ItemPaneManager: {
    registerSection(options: {
      paneID: string; pluginID: string;
      header: { l10nID: string; icon: string };
      sidenav: { l10nID: string; icon: string };
      onItemChange(event: PaneEvent): void;
      onRender(event: PaneEvent): void;
    }): string;
    unregisterSection(id: string): void;
  };
  ProtPeek?: { open(itemId?: number, identifier?: string): Promise<Window | undefined> };
}

declare const Zotero: ZoteroPluginHost;
declare const ChromeUtils: { importESModule(url: string): { FilePicker: new () => ZoteroFilePicker } };
declare const IOUtils: {
  read(path: string, options: { maxBytes: number }): Promise<Uint8Array>;
  write(path: string, data: Uint8Array, options: { mode: 'create' | 'overwrite' }): Promise<number>;
};
declare const Services: { io: { newURI(url: string): unknown } };
declare const Cc: Record<string, { getService(type: unknown): {
  registerChrome(uri: unknown, entries: string[][]): { destruct(): void };
} }>;
declare const Ci: { amIAddonManagerStartup: unknown };

const PLUGIN_ID = 'protpeek-zotero@momisback.github.io';
const XHTML = 'http://www.w3.org/1999/xhtml';
const ITEM_PANE_ICON_URL = 'chrome://protpeek/content/icon-toolbar-16.png';
const viewers = new Set<Window>();
const controlDocuments = new Set<Document>();
const controls = new WeakSet<Element>();
let chromeHandle: { destruct(): void } | undefined;
let sectionId: string | undefined;
let alive = false;

function rememberControl(control: Element): void {
  // Zotero replaces selection popups without closing the reader. Track only
  // their document, so discarded buttons and their click handlers can be GC'd.
  control.setAttribute('data-protpeek-control', '');
  controls.add(control);
  const doc = control.ownerDocument;
  if (controlDocuments.has(doc)) return;
  controlDocuments.add(doc);
  doc.defaultView?.addEventListener('pagehide', onPageHide);
}

function onPageHide(event: PageTransitionEvent): void {
  const doc = event.target as Document | null;
  if (doc !== null && !event.persisted) releaseControls(doc);
}

function releaseControls(doc: Document): void {
  if (!controlDocuments.delete(doc)) return;
  doc.defaultView?.removeEventListener('pagehide', onPageHide);
  for (const control of doc.querySelectorAll('[data-protpeek-control]')) {
    if (controls.has(control)) control.remove();
  }
}

async function open(itemId?: number, identifier?: string): Promise<Window | undefined> {
  const owner = Zotero.getMainWindow();
  if (!alive || owner === undefined) return undefined;
  if (identifier !== undefined && parseStructureIdentifier(identifier) === null) {
    throw new Error('Invalid structure identifier.');
  }
  if (itemId === undefined) {
    const tabId = owner.Zotero_Tabs?.selectedID;
    itemId = tabId === undefined ? undefined : Zotero.Reader.getByTabID(tabId)?.itemID;
    itemId ??= owner.ZoteroPane?.getSelectedItems()[0]?.id;
  }
  let attachment: ZoteroItem | undefined;
  let error = 'Select a paper with a local PDF or HTML attachment, or use Open.';
  if (itemId !== undefined) {
    try { attachment = await resolveArticleAttachment(Zotero, itemId); }
    catch (cause: unknown) { if (cause instanceof Error) error = cause.message; }
  }
  if (!alive || owner.closed) return undefined;
  const tabId = attachment?.id ?? itemId ?? 0;
  const title = attachment?.getField('title') || 'No readable document selected';
  let exportWindow: Window = owner;
  const exportActions = createZoteroExportActions({
    createPicker: () => {
      const { FilePicker } = ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs');
      return new FilePicker();
    },
    decodeBase64: value => exportWindow.atob(value),
    encodeUTF8: value => new TextEncoder().encode(value),
    write: (path, data, options) => IOUtils.write(path, data, options),
  }, () => exportWindow);
  const bridge: ZoteroPanelBridge = {
    itemId: tabId,
    title,
    ...(identifier === undefined ? {} : { initialIdentifier: identifier }),
    scan: () => attachment === undefined
      ? Promise.resolve({ tabId, title, error, structures: [] })
      : scanZoteroArticle(Zotero, attachment, (path) => snapshotHtmlLinks(
          owner.document, (maxBytes) => IOUtils.read(path, { maxBytes }),
        )),
    // Retain the legacy callback name for older viewer bridges; both actions
    // now open the Android beta group through Zotero's external browser.
    openFeedbackForm: () => Zotero.launchURL(ANDROID_BETA_URL),
    openSharePage: () => Zotero.launchURL(ANDROID_BETA_URL),
    ...createZoteroBackgroundPreference(Zotero.Prefs),
    ...exportActions,
  };
  // A non-modal native window keeps the PDF visible. The original ProtPeek UI
  // and Mol* run in its local iframe, with only this narrow bridge.
  const viewer = owner.openDialog(
    'chrome://protpeek/content/window.xhtml',
    '_blank',
    'chrome,centerscreen,resizable,dialog=no,width=520,height=820',
    bridge,
  );
  exportWindow = viewer;
  viewers.add(viewer);
  // openDialog can unload its initial about:blank document before our window
  // loads. Only remove the viewer when the actual top-level document unloads.
  const onUnload = (event: Event): void => {
    if (event.target !== viewer.document
      || viewer.document.documentURI !== 'chrome://protpeek/content/window.xhtml') return;
    viewers.delete(viewer);
    viewer.removeEventListener('unload', onUnload);
  };
  viewer.addEventListener('unload', onUnload);
  return viewer;
}

function openFromControl(itemId?: number, identifier?: string): void {
  void open(itemId, identifier).catch((error: unknown) => Zotero.logError(error));
}

function readerToolbar({ reader, doc, append }: ReaderEvent): void {
  const control = doc.createElementNS(XHTML, 'button');
  control.setAttribute('type', 'button');
  control.title = 'Inspect protein structures in this document';
  control.setAttribute('data-protpeek-toolbar', '');
  control.style.cssText = 'font:inherit;color:var(--fill-secondary, inherit);background:transparent;'
    + 'border:0;padding:4px 8px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;'
    + '-moz-window-dragging:no-drag;';
  const icon = doc.createElementNS(XHTML, 'img');
  icon.setAttribute('alt', '');
  icon.setAttribute('width', '16');
  icon.setAttribute('height', '16');
  // The reader document cannot load the plugin's chrome:// image directly.
  icon.setAttribute('src', readerToolbarIcon);
  icon.setAttribute('srcset', `${readerToolbarIconHighDpi} 2x`);
  control.append(icon, 'ProtPeek');
  control.addEventListener('click', () => openFromControl(reader.itemID));
  rememberControl(control);
  append(control);
}

function selectionPopup({ reader, doc, params, append }: ReaderEvent): void {
  const identifier = identifierFromContextMenuSelection(params.annotation?.text);
  if (identifier === null) return;
  const control = doc.createElementNS(XHTML, 'button');
  control.setAttribute('type', 'button');
  control.textContent = `Open ${identifier} in ProtPeek`;
  control.addEventListener('click', () => openFromControl(reader.itemID, identifier));
  rememberControl(control);
  append(control);
}

function onMainWindowLoad({ window }: { window: ZoteroWindow }): void {
  if (!alive || window.document.getElementById('protpeek-tools-menu') !== null) return;
  const menu = window.document.getElementById('menu_ToolsPopup');
  if (menu === null) return;
  const control = window.document.createElementNS(
    'http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul', 'menuitem',
  );
  control.id = 'protpeek-tools-menu';
  control.setAttribute('label', 'ProtPeek — Protein structures');
  control.addEventListener('command', () => openFromControl());
  menu.append(control);
  rememberControl(control);
}

function onMainWindowUnload({ window }: { window: ZoteroWindow }): void {
  releaseControls(window.document);
}

async function startup({ rootURI }: { rootURI: string }): Promise<void> {
  await Zotero.initializationPromise;
  const factory = Cc['@mozilla.org/addons/addon-manager-startup;1'];
  if (factory === undefined) throw new Error('The Zotero chrome registry is unavailable.');
  chromeHandle = factory.getService(Ci.amIAddonManagerStartup).registerChrome(
    Services.io.newURI(`${rootURI}manifest.json`), [['content', 'protpeek', './']],
  );
  alive = true;
  Zotero.ProtPeek = { open };
  Zotero.Reader.registerEventListener('renderToolbar', readerToolbar, PLUGIN_ID);
  Zotero.Reader.registerEventListener('renderTextSelectionPopup', selectionPopup, PLUGIN_ID);
  sectionId = Zotero.ItemPaneManager.registerSection({
    paneID: 'protpeek-structures', pluginID: PLUGIN_ID,
    header: { l10nID: 'protpeek-section-title', icon: ITEM_PANE_ICON_URL },
    sidenav: { l10nID: 'protpeek-section-tooltip', icon: ITEM_PANE_ICON_URL },
    onItemChange: ({ item, setEnabled }) => {
      setEnabled(item !== undefined && (item.isRegularItem() || isSupportedAttachment(item)));
    },
    onRender: ({ doc, body, item }) => {
      body.replaceChildren();
      const control = doc.createElementNS(XHTML, 'button');
      control.setAttribute('type', 'button');
      control.textContent = 'Open ProtPeek';
      control.addEventListener('click', () => openFromControl(item?.id));
      const description = doc.createElementNS(XHTML, 'p');
      description.textContent = 'Scan this paper locally and inspect its protein structures.';
      body.append(control, description);
    },
  });
  for (const window of Zotero.getMainWindows()) onMainWindowLoad({ window });
}

function shutdown(): void {
  alive = false;
  for (const viewer of viewers) if (!viewer.closed) viewer.close();
  viewers.clear();
  for (const doc of controlDocuments) releaseControls(doc);
  Zotero.Reader.unregisterEventListener('renderToolbar', readerToolbar);
  Zotero.Reader.unregisterEventListener('renderTextSelectionPopup', selectionPopup);
  if (sectionId !== undefined) Zotero.ItemPaneManager.unregisterSection(sectionId);
  sectionId = undefined;
  delete Zotero.ProtPeek;
  chromeHandle?.destruct();
  chromeHandle = undefined;
}

// Zotero's bootstrap loader looks up lifecycle hooks on the script global.
Object.assign(globalThis, {
  startup, shutdown, onMainWindowLoad, onMainWindowUnload,
  install: (): void => {}, uninstall: (): void => {},
});
