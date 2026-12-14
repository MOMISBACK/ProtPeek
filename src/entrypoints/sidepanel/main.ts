// SPDX-License-Identifier: MPL-2.0
import './style.css';

import { browser } from 'wxt/browser';

import {
  ACTIVATION_REFRESH_DELAY_MS,
  isRefreshableActiveTabUpdate,
  parseArticlePageChangedMessage,
  parsePanelMessage,
} from '../../browser/sidePanelSession';
import { WebExtensionAdapter } from '../../browser/webExtensionAdapter';
import { scanArticleTab } from '../../extension/articleScanTask';
import { hasPdfRoute, PDF_OPEN_HINT, PdfScanSession, webDocumentUrl } from '../../pdf/session';
import { ProtPeekApp } from '../../ui/ProtPeekApp';
import { ReviewPrompt } from '../../ui/components/ReviewPrompt';
import { ANDROID_BETA_URL, CHROME_REVIEWS_URL, FIREFOX_REVIEWS_URL } from '../../ui/feedback';
import { ReviewPromptSchedule } from '../../ui/reviewPrompt';
import { logger } from '../../utils/logger';

const root = document.querySelector<HTMLElement>('#app');

if (root === null) {
  throw new Error('ProtPeek root element is missing');
}

const reviewUrl = import.meta.env.BROWSER === 'firefox'
  ? FIREFOX_REVIEWS_URL
  : CHROME_REVIEWS_URL;
const reviewPrompt = new ReviewPrompt(
  new ReviewPromptSchedule(browser.storage.local),
  () => browser.tabs.create({ url: reviewUrl }),
);
const adapter = new WebExtensionAdapter();
const pdf = new PdfScanSession();
let activePdf: { tabId: number; url: string } | undefined;
const app = new ProtPeekApp(root, {
  onScanInvalidated: () => pdf.cancel(),
  scanPdfFile: (file, isCurrent) => pdf.scan(file, -1, isCurrent),
  async scanArticle(tabId, windowId, isCurrent) {
    const tab = await browser.tabs.get(tabId);
    if (!isCurrent()) return;
    if (tab.id !== tabId || !tab.active || tab.windowId !== windowId) {
      throw new Error('The active tab changed');
    }
    const url = webDocumentUrl(tab.url);
    activePdf = undefined;
    if (tab.url?.startsWith('file:') || tab.url?.startsWith('blob:')) {
      return { tabId, structures: [], error: PDF_OPEN_HINT };
    }

    // Built-in viewers can refuse injection entirely (Firefox), or return a
    // PDF document shell (Chromium). Only the tab API supplies the fetch URL.
    let pdfDocument = false;
    const outcome = await scanArticleTab(tabId, async () => {
      const result = await adapter.scanTab(tabId);
      pdfDocument = typeof result === 'object' && result !== null &&
        'protpeekPdf' in result && result.protpeekPdf === true;
      return result;
    });
    if (!isCurrent()) return;
    // Firefox exposes a built-in viewer icon even on opaque download URLs.
    // Use this hint only if scripting was denied and only for the active URL.
    const firefoxReader = outcome.status === 'failure' &&
      tab.favIconUrl === 'chrome://global/skin/icons/pdf.svg';
    if (url && (pdfDocument || firefoxReader || (!outcome.payload.structures.length && hasPdfRoute(url)))) {
      const current = await browser.tabs.get(tabId);
      if (!isCurrent() || !current.active || current.windowId !== windowId ||
        current.id !== tabId || webDocumentUrl(current.url) !== url) return;
      activePdf = { tabId, url };
      return pdf.scan(url, tabId, isCurrent);
    }
    if (outcome.status === 'failure') {
      return { tabId, structures: [], error: 'This page cannot be scanned. ' + PDF_OPEN_HINT };
    }
    return outcome.payload;
  },
  sharePageUrl: ANDROID_BETA_URL,
  notice: reviewPrompt.element,
  onStructureLoaded: () => reviewPrompt.recordSuccessfulUse(),
});
void app.initialize();

// Listen from the live panel document so ordinary background tab changes never
// trigger page access while ProtPeek is closed.
let tabActivationListener:
  | Parameters<typeof browser.tabs.onActivated.addListener>[0]
  | undefined;
let tabUpdateListener:
  | Parameters<typeof browser.tabs.onUpdated.addListener>[0]
  | undefined;
let articleChangeListener:
  | Parameters<typeof browser.runtime.onMessage.addListener>[0]
  | undefined;
let activationTimer: number | undefined;
let closed = false;

function clearActivationTimer(): void {
  if (activationTimer === undefined) return;
  window.clearTimeout(activationTimer);
  activationTimer = undefined;
}

function requestArticleRefresh(tabId: number, windowId: number): void {
  if (closed) return;
  clearActivationTimer();
  void app.refreshArticleTab(tabId, windowId);
}

void browser.windows
  .getCurrent()
  .then((currentWindow) => {
    const panelWindowId = currentWindow.id;
    if (closed || panelWindowId === undefined) return;
    tabActivationListener = ({ tabId, windowId }) => {
      if (windowId !== panelWindowId || app.activeArticleTabId === tabId) return;
      clearActivationTimer();
      activePdf = undefined;
      app.activateArticleTab(tabId);
      // A completed navigation cancels *this* activation's timer. Never
      // suppress A after A → B → A because of a scan from the first visit.
      activationTimer = window.setTimeout(() => {
        activationTimer = undefined;
        if (app.activeArticleTabId === tabId) requestArticleRefresh(tabId, panelWindowId);
      }, ACTIVATION_REFRESH_DELAY_MS);
    };
    tabUpdateListener = (tabId, changeInfo, tab) => {
      // A PDF page jump and Firefox's second completion notification refer
      // to the same document. A real reload first emits status=loading.
      if (changeInfo.status !== 'loading' && activePdf?.tabId === tabId &&
        webDocumentUrl(changeInfo.url ?? tab.url) === activePdf.url) return;
      if (
        tab.active &&
        tab.windowId === panelWindowId &&
        (changeInfo.status === 'loading' || changeInfo.url !== undefined)
      ) {
        clearActivationTimer();
        activePdf = undefined;
        app.activateArticleTab(tabId, true);
      }
      if (
        !isRefreshableActiveTabUpdate(
          changeInfo.status,
          changeInfo.url,
          tab.status,
          tab.active,
          tab.windowId,
          panelWindowId,
        )
      ) {
        return;
      }
      requestArticleRefresh(tabId, panelWindowId);
    };
    articleChangeListener = (message, sender) => {
      const toolbar = parsePanelMessage(message);
      if (toolbar?.type === 'protpeek-toolbar-refresh') {
        if (
          toolbar.windowId === panelWindowId &&
          sender.tab === undefined &&
          (app.activeArticleTabId === undefined || toolbar.tabId === app.activeArticleTabId)
        ) {
          clearActivationTimer();
          void app.refreshArticleTab(toolbar.tabId, panelWindowId, true);
        }
        return false;
      }
      if (app.readingLocalPdf || activePdf || parseArticlePageChangedMessage(message) === undefined) return false;
      const tab = sender.tab;
      if (
        tab?.id === undefined ||
        (app.activeArticleTabId !== undefined && tab.id !== app.activeArticleTabId) ||
        !tab.active ||
        tab.windowId !== panelWindowId
      ) {
        return false;
      }
      requestArticleRefresh(tab.id, panelWindowId);
      return false;
    };
    browser.tabs.onActivated.addListener(tabActivationListener);
    browser.tabs.onUpdated.addListener(tabUpdateListener);
    browser.runtime.onMessage.addListener(articleChangeListener);

    void browser.tabs
      .query({ active: true, windowId: panelWindowId })
      .then(([tab]) => {
        if (
          tab?.id === undefined ||
          !tab.active ||
          tab.windowId !== panelWindowId ||
          closed || app.activeArticleTabId !== undefined
        ) {
          return;
        }
        app.activateArticleTab(tab.id);
        if (tab.status !== 'loading') {
          requestArticleRefresh(tab.id, panelWindowId);
        }
      })
      .catch((error: unknown) =>
        logger.warn('Could not inspect the initial active tab', error),
      );
  })
  .catch((error: unknown) => logger.warn('Could not watch active tabs', error));

window.addEventListener(
  'pagehide',
  () => {
    closed = true;
    pdf.cancel();
    activePdf = undefined;
    reviewPrompt.dispose();
    clearActivationTimer();
    if (tabActivationListener !== undefined) {
      browser.tabs.onActivated.removeListener(tabActivationListener);
    }
    if (tabUpdateListener !== undefined) {
      browser.tabs.onUpdated.removeListener(tabUpdateListener);
    }
    if (articleChangeListener !== undefined) {
      browser.runtime.onMessage.removeListener(articleChangeListener);
    }
  },
  { once: true },
);
