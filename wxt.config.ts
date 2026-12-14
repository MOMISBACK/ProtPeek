// SPDX-License-Identifier: MPL-2.0
import { defineConfig } from 'wxt';

const ARTICLE_HOSTS = ['http://*/*', 'https://*/*'];

const ICONS = {
  16: 'icon-16.png',
  32: 'icon-32.png',
  48: 'icon-48.png',
  96: 'icon-96.png',
  128: 'icon-128.png',
};

const TOOLBAR_ICONS = {
  16: 'icon-toolbar-16.png',
  32: 'icon-toolbar-32.png',
};

export default defineConfig({
  srcDir: 'src',
  manifestVersion: 3,
  targetBrowsers: ['chrome', 'firefox'],
  zip: {
    dotSources: true,
    excludeSources: [
      '.git/**',
      '.wxt/**',
      '.DS_Store',
      'coverage/**',
      'release/*.zip',
      'release/*.xpi',
    ],
  },
  manifest: ({ browser }) => ({
    name: 'ProtPeek – Protein Structure Viewer',
    short_name: 'ProtPeek',
    description: 'Find PDB, UniProt and AlphaFold IDs in articles and PDFs. View 3D structures in your browser side panel.',
    homepage_url: 'https://github.com/MOMISBACK/ProtPeek',
    action: {
      default_icon: TOOLBAR_ICONS,
      ...(browser === 'firefox' ? {
        theme_icons: [16, 32].map((size) => ({
          size,
          light: `icon-toolbar-light-${size}.png`,
          dark: `icon-toolbar-${size}.png`,
        })),
      } : {}),
      default_title: 'Open ProtPeek',
    },
    icons: ICONS,
    permissions: ['scripting', 'contextMenus', 'storage'],
    host_permissions: ARTICLE_HOSTS,
    content_security_policy: {
      // The active document may be hosted by any publisher. Only extension
      // resources can provide code, including the bundled PDF.js worker.
      extension_pages: "script-src 'self'; object-src 'self'; worker-src 'self'; connect-src 'self' https: http:;",
    },
    ...(browser === 'chrome'
      ? { minimum_chrome_version: '116' }
      : {}),
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              data_collection_permissions: {
                required: ['searchTerms', 'browsingActivity'],
              },
              id: 'protpeek@momisback.github.io',
              strict_min_version: '140.0',
            },
          },
        }
      : {}),
  }),
});
