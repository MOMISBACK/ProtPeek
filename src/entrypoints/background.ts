// SPDX-License-Identifier: MPL-2.0
import { browser } from 'wxt/browser';

import { WebExtensionAdapter } from '../browser/webExtensionAdapter';
import type { ToolbarRefreshMessage } from '../browser/sidePanelSession';
import {
  loadStorageKey,
  scanStorageKey,
  type LoadPayload,
} from '../browser/sessionPayloads';
import { identifierFromContextMenuSelection } from '../extension/contextMenuSelection';
import { logger } from '../utils/logger';

const CONTEXT_MENU_ID = 'protpeek-view-selection';

export default defineBackground(() => {
  const adapter = new WebExtensionAdapter();

  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.create({
      contexts: ['selection'],
      documentUrlPatterns: ['http://*/*', 'https://*/*'],
      id: CONTEXT_MENU_ID,
      title: 'View in ProtPeek',
    });
  });

  browser.action.onClicked.addListener((tab) => {
    const windowId = tab.windowId;
    if (windowId === undefined) {
      logger.warn('Toolbar action has no browser window');
      return;
    }

    void adapter.openSidePanel(windowId).catch((error: unknown) =>
      logger.warn('Toolbar action did not complete', error),
    );
    // An existing panel needs an explicit refresh. A newly opened panel
    // scans its own initial tab, so no receiver here is expected in that case.
    if (tab.id !== undefined) {
      const message: ToolbarRefreshMessage = {
        type: 'protpeek-toolbar-refresh', tabId: tab.id, windowId,
      };
      void browser.runtime.sendMessage(message).catch(() => undefined);
    }
  });

  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (
      info.menuItemId !== CONTEXT_MENU_ID ||
      tab?.windowId === undefined ||
      info.selectionText === undefined
    ) {
      return;
    }

    const identifier = identifierFromContextMenuSelection(info.selectionText);
    if (identifier === null) return;

    const payload: LoadPayload = { identifier };
    const storing = browser.storage.session.set({
      [loadStorageKey(tab.windowId)]: payload,
    });
    const opening = adapter.openSidePanel(tab.windowId);
    void Promise.allSettled([storing, opening]).then((results) => {
      for (const result of results) {
        if (result.status === 'rejected') {
          logger.warn('Context menu action did not complete', result.reason);
        }
      }
    });
  });

  browser.windows.onRemoved.addListener((windowId) => {
    void browser.storage.session
      .remove([scanStorageKey(windowId), loadStorageKey(windowId)])
      .catch((error: unknown) => logger.warn('Could not clear window session data', error));
  });
});
