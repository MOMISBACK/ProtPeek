// SPDX-License-Identifier: MPL-2.0
import { chainTargetName, type ChainTarget } from '../structures/chainTarget';
import { browser } from 'wxt/browser';

import {
  loadStorageKey,
  scanStorageKey,
  type LoadPayload,
  type ScanPayload,
} from '../browser/sessionPayloads';
import { sidePanelTabActivatedMessage } from '../browser/sidePanelSession';
import {
  PerformanceRecorder,
  sampleAnimationFrames,
} from '../performance/PerformanceRecorder';
import { parseStructureIdentifier } from '../structures/identifiers';
import { LoadCoordinator } from '../structures/loaders/LoadCoordinator';
import { loadAlphaFoldStructure } from '../structures/loaders/alphafold';
import { StructureLoadError, toStructureLoadError } from '../structures/loaders/errors';
import { loadLocalStructure } from '../structures/loaders/local';
import { loadRcsbStructure } from '../structures/loaders/rcsb';
import type { LoadedStructureData, LoadTimings } from '../structures/types';
import { logger } from '../utils/logger';
import { LazyStructureViewer } from '../viewer/LazyStructureViewer';
import type {
  SelectionRepresentation,
  StructureColorMode,
  StructureExport,
  StructureImageExport,
  StructureRepresentation,
  StructureViewer,
  ViewerSelection,
  ViewerBackground,
} from '../viewer/StructureViewer';
import { button, element, setHidden } from './components/dom';
import { StructurePanel } from './components/StructurePanel';
import { pageScanPresentation } from './pageScanPresentation';
import { ANDROID_BETA_URL } from './feedback';
import { ViewerBackgroundPreference } from './viewerBackgroundPreference';

type Loader = (signal: AbortSignal) => Promise<LoadedStructureData>;
type PanelSection = 'open' | 'page';

interface ProtPeekAppOptions {
  scanArticle?: (
    tabId: number, windowId: number, isCurrent: () => boolean,
  ) => Promise<ScanPayload | undefined>;
  scanPdfFile?: (file: File, isCurrent: () => boolean) => Promise<ScanPayload>;
  onScanInvalidated?: () => void;
  sharePageUrl?: string;
  openSharePage?: () => void;
  saveStructure?: (exported: StructureExport) => Promise<void>;
  saveImage?: (exported: StructureImageExport) => Promise<void>;
  notice?: HTMLElement;
  onStructureLoaded?: () => void;
}

const ERROR_MESSAGES: Record<string, string> = {
  'file-too-large': 'This structure is too large to open safely',
  'invalid-file': 'This file could not be read',
  network: 'The structure service is unavailable',
  'not-found': 'Structure not found',
  'unsupported-file': 'Unsupported structure file',
  'webgl-unavailable': 'WebGL is unavailable. Check hardware acceleration and restart the application',
};

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

function actionIcon(
  label: string,
  className: string,
  paths: readonly string[],
): HTMLButtonElement {
  const action = button('', { className, title: label });
  action.setAttribute('aria-label', label);
  const icon = document.createElementNS(SVG_NAMESPACE, 'svg');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('class', 'action-icon');
  icon.setAttribute('viewBox', '0 0 24 24');
  for (const pathData of paths) {
    const path = document.createElementNS(SVG_NAMESPACE, 'path');
    path.setAttribute('d', pathData);
    icon.append(path);
  }
  action.append(icon);
  return action;
}

export class ProtPeekApp {
  readonly #root: HTMLElement;
  readonly #viewerHost = element('div', { className: 'viewer-host' });
  readonly #viewerFrame = element('section', { className: 'viewer-frame' });
  readonly #viewerWorkspace = element('section', {
    className: 'viewer-workspace',
  });
  readonly #pageView = element('section', { className: 'app-page page-view' });
  readonly #openView = element('section', { className: 'app-page open-view' });
  readonly #pageHero = element('div', { className: 'page-hero' });
  readonly #pageStatus = element('div', { className: 'page-scan-status' });
  readonly #feedbackLink?: HTMLAnchorElement;
  readonly #pageResults = element('div', { className: 'page-results' });
  readonly #pageResultsHeading = element('div', {
    className: 'page-section-title results-heading',
  });
  readonly #pageSource = element('div', { className: 'page-section-title', text: 'THIS PAGE' });
  readonly #viewerSource = element('span', { className: 'viewer-detected-label', text: 'THIS PAGE' });
  readonly #pageScanButton = button('↻', {
    className: 'scan-button',
    title: 'Scan this page again',
  });
  readonly #viewerScanButton = button('↻', {
    className: 'scan-button compact-scan-button',
    title: 'Scan this page again',
  });
  readonly #viewerDetectedBar = element('section', {
    className: 'viewer-detected-bar',
  });
  readonly #viewerDetectedItems = element('div', {
    className: 'viewer-detected-items',
  });
  readonly #openError = element('p', { className: 'open-error' });
  readonly #dropOverlay = element('div', {
    className: 'drop-overlay',
    text: 'Drop structure',
  });
  readonly #status = element('div', { className: 'load-status' });
  readonly #hoverLabel = element('div', { className: 'hover-label' });
  readonly #errorBox = element('div', { className: 'error-box' });
  readonly #errorText = element('span');
  readonly #retryButton = button('Retry', { className: 'text-button' });
  readonly #keepButton = button('Keep current', { className: 'text-button keep-button' });
  readonly #cancelButton = button('Cancel', { className: 'text-button' });
  readonly #resetButton = actionIcon(
    'Reset view', 'viewer-button reset-view-button',
    ['M3 11a9 9 0 1 1 2.7 7.3', 'M3 5v6h6', 'M9 12h6', 'M12 9v6'],
  );
  readonly #downloadButton = actionIcon(
    'Export visible structure as PDBx/mmCIF',
    'viewer-button download-button',
    ['M12 3v11', 'M7 10l5 5 5-5', 'M5 18v3h14v-3'],
  );
  readonly #imageButton = actionIcon(
    'Export current view as PNG',
    'viewer-button image-button',
    ['M4 7h4l1.5-2h5L16 7h4v12H4z', 'M12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z'],
  );
  readonly #identifierInput = element('input', { className: 'identifier-input' });
  readonly #fileInput = element('input', { className: 'visually-hidden' });
  readonly #dropZone = button('', {
    className: 'dropzone',
  });
  readonly #pageTab = button('Article', { className: 'nav-tab' });
  readonly #structureCount = element('span', { className: 'structure-count' });
  readonly #openTab = button('Open', { className: 'nav-tab' });
  readonly #header = element('header', { className: 'topbar' });
  readonly #viewStructureButton = button('Structure', { className: 'nav-tab' });
  readonly #footer = element('footer', { className: 'app-footer' });
  readonly #autoRotateButton = actionIcon(
    'Auto rotate', 'viewer-button auto-rotate-button',
    ['M4 10a8 8 0 1 1 2 8', 'M4 4v6h6'],
  );
  readonly #expandButton = actionIcon(
    'Expand viewer', 'viewer-button expand-button',
    ['M8 4H4v4', 'M16 4h4v4', 'M4 16v4h4', 'M20 16v4h-4'],
  );
  readonly #coordinator = new LoadCoordinator();
  readonly #benchmarkEnabled =
    import.meta.env.DEV || new URL(location.href).searchParams.has('benchmark');
  readonly #performance = new PerformanceRecorder();
  readonly #viewer: LazyStructureViewer;
  readonly #panel: StructurePanel;
  readonly #resizeObserver: ResizeObserver;
  readonly #backgroundPreference: ViewerBackgroundPreference;
  readonly #options: ProtPeekAppOptions;
  #disposed = false;
  #autoRotate = false;
  #expanded = false;
  readonly #onViewerKeyDown = (event: KeyboardEvent): void => {
    if (!this.#expanded) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.#setExpanded(false);
      this.#expandButton.focus();
    } else if (event.key === 'Tab') {
      const controls = Array.from(this.#viewerFrame.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
        .filter(control => control.getClientRects().length > 0);
      const first = controls[0];
      const last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first && last !== undefined) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last && first !== undefined) {
        event.preventDefault(); first.focus();
      }
    }
  };
  #activeArticleTabId: number | undefined;
  #articleScanGeneration = 0;
  #localPdfName: string | undefined;
  #activeIdentifierKey: string | undefined;
  #dragDepth = 0;
  #activeLabel: string | undefined;
  #loading = false;
  #contextLost = false;
  #exporting = false;
  #activeSection: PanelSection = 'page';
  #lastLoad: { label: string; retry: () => Promise<void> } | undefined;
  #loadGeneration = 0;
  #viewerActionGeneration = 0;
  #viewerActionQueue: Promise<void> = Promise.resolve();
  #storageListener:
    | Parameters<typeof browser.storage.onChanged.addListener>[0]
    | undefined;
  #windowId: number | undefined;

  constructor(root: HTMLElement, options: ProtPeekAppOptions = {}) {
    this.#root = root;
    this.#options = options;
    const sharePageUrl = options.sharePageUrl ?? ANDROID_BETA_URL;
    if (sharePageUrl !== undefined) {
      this.#feedbackLink = element('a', { className: 'feedback-link', text: 'Join Android Beta' });
      this.#feedbackLink.href = sharePageUrl;
      this.#feedbackLink.target = '_blank';
      this.#feedbackLink.rel = 'noopener noreferrer';
      const openSharePage = options.openSharePage;
      if (openSharePage !== undefined) {
        this.#feedbackLink.addEventListener('click', event => {
          event.preventDefault();
          openSharePage();
        });
      }
    }
    this.#backgroundPreference = new ViewerBackgroundPreference(browser.storage.local);
    this.#viewer = new LazyStructureViewer(this.#viewerHost, {
      onContextLost: () => {
        if (this.#disposed || this.#contextLost) return;
        this.#contextLost = true;
        this.#setExpanded(false);
        this.#cancelTask();
        this.#stopAutoRotate();
        this.#showError('WebGL context lost. If it does not recover, reopen ProtPeek.', false);
      },
      onContextRestored: () => {
        if (this.#disposed || !this.#contextLost) return;
        this.#contextLost = false;
        if (this.#lastLoad) this.#showLoadFailure('Opening was interrupted');
        else this.#clearError();
        this.#syncControls();
      },
      onHover: (residue) => {
        if (this.#loading || this.#contextLost || !this.#activeLabel) return;
        this.#hoverLabel.textContent = residue === null
          ? ''
          : `Chain ${residue.chainId} · ${residue.compId} ${residue.number}${residue.insertionCode}`;
        setHidden(this.#hoverLabel, residue === null);
      },
      onSelection: (residue) => {
        if (this.#activeLabel && !this.#lastLoad && !this.#contextLost) this.#panel.highlightResidue(residue);
      },
    });
    this.#panel = new StructurePanel({
      onBackground: (background) => this.#setBackground(background),
      onChainVisible: (chainId, visible) => this.#chainVisible(chainId, visible),
      onColorMode: (mode) => this.#colorMode(mode),
      onColorSelection: (color) => this.#colorSelection(color),
      onFocusSelection: () => this.#focusSelection(),
      onIsolate: (selection) => this.#isolate(selection),
      onRepresentation: (representation) => this.#representation(representation),
      onResetView: () => this.#resetView(),
      onSelect: (selection, focus) => this.#select(selection, focus),
      onSelectionRepresentation: (representation) =>
        this.#selectionRepresentation(representation),
      onShowAll: () => this.#showAll(),
    });

    this.#build();
    this.#bind();
    if (this.#benchmarkEnabled) {
      Object.assign(globalThis, {
        __PROTPEEK_BENCHMARK__: {
          loads: () => this.#performance.records(),
          sampleFps: (durationMs?: number) => sampleAnimationFrames(durationMs),
        },
      });
    }
    this.#resizeObserver = new ResizeObserver(() => this.#viewer.resize());
    this.#resizeObserver.observe(this.#viewerFrame);
  }

  async initialize(): Promise<void> {
    try {
      const background = await this.#backgroundPreference.read();
      if (!this.#disposed) this.#applyBackground(background);
    } catch (error) {
      logger.warn('Could not read the viewer background preference', error);
    }
    try {
      const currentWindow = await browser.windows.getCurrent();
      this.#windowId = currentWindow.id;
      if (this.#windowId === undefined) return;
      await this.#readSessionPayloads();
    } catch (error) {
      logger.warn('Could not initialize session integration', error);
    }
  }

  get activeArticleTabId(): number | undefined { return this.#activeArticleTabId; }

  /** Includes completed scans so DOM mutations cannot displace an explicitly chosen PDF. */
  get readingLocalPdf(): boolean { return this.#localPdfName !== undefined; }

  #invalidateScan(): void {
    this.#articleScanGeneration++;
    this.#localPdfName = undefined;
    this.#options.onScanInvalidated?.();
  }

  /** Clears cross-tab detections and rejects late scan results from the old tab. */
  activateArticleTab(tabId: number, navigation = false): void {
    if (this.#disposed || (!navigation && this.#activeArticleTabId === tabId)) return;
    this.#invalidateScan();
    this.#activeArticleTabId = tabId;
    this.#resetArticleResults();
  }

  #resetArticleResults(): void {
    const pdf = this.#localPdfName;
    this.#pageView.classList.toggle('is-local-pdf', this.readingLocalPdf);
    this.#pageView.classList.remove('is-dragover');
    this.#pageTab.classList.remove('is-dragover');
    this.#pageView.scrollTop = 0;
    this.#pageSource.textContent = pdf ?? 'THIS PAGE';
    this.#pageSource.title = pdf ?? '';
    this.#viewerSource.textContent = pdf ? 'PDF' : 'THIS PAGE';
    this.#viewerSource.title = pdf ?? '';
    this.#viewerDetectedBar.setAttribute('aria-label', pdf
      ? `Identifiers detected in ${pdf}` : 'Identifiers detected on this page');
    this.#setScanBusy(this.readingLocalPdf);
    this.#setStructureCount(0);
    this.#pageResultsHeading.textContent = '';
    this.#pageResults.replaceChildren(this.#pageResultsHeading);
    this.#viewerDetectedItems.replaceChildren();
    this.#pageStatus.textContent = pdf ? 'Scanning PDF…' : 'Scanning this page…';
    setHidden(this.#pageHero, false);
    setHidden(this.#pageResults, true);
    setHidden(this.#viewerDetectedBar, true);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#invalidateScan();
    this.#loadGeneration++;
    this.#viewerActionGeneration++;
    this.#lastLoad = undefined;
    this.#setExpanded(false);
    document.removeEventListener('keydown', this.#onViewerKeyDown);
    this.#coordinator.cancel();
    this.#viewer.dispose();
    this.#panel.dispose();
    this.#resizeObserver.disconnect();
    if (this.#storageListener !== undefined) {
      browser.storage.onChanged.removeListener(this.#storageListener);
    }
  }

  #build(): void {
    const brand = element('img', { className: 'app-icon' });
    brand.src = new URL('../../public/icon-32.png', import.meta.url).href;
    brand.alt = 'ProtPeek';
    brand.width = 28;
    brand.height = 28;
    this.#header.append(brand);
    this.#viewStructureButton.disabled = true;
    this.#setStructureCount(0);

    const initialScan = pageScanPresentation(null);
    this.#pageHero.append(
      element('h1', { className: 'page-title' }, [
        document.createTextNode('Read the paper.'),
        element('br'),
        document.createTextNode('See the structure.'),
      ]),
      element('p', {
        className: 'page-subtitle',
        text: 'Find PDB, UniProt and AlphaFold identifiers on this page.',
      }),
      this.#pageStatus,
    );
    if (this.#feedbackLink !== undefined) this.#footer.append(this.#feedbackLink);
    this.#pageStatus.textContent = initialScan.status;
    this.#pageStatus.setAttribute('role', 'status');
    this.#pageStatus.setAttribute('aria-live', 'polite');
    this.#pageResults.append(this.#pageResultsHeading);
    setHidden(this.#pageResults, true);
    for (const scanButton of [this.#pageScanButton, this.#viewerScanButton]) {
      scanButton.setAttribute('aria-label', 'Scan this page again');
    }
    this.#pageView.id = 'page-panel';
    this.#pageView.setAttribute('role', 'tabpanel');
    this.#pageView.setAttribute('aria-labelledby', 'page-tab');
    const heading = element('div', { className: 'page-heading' }, [this.#pageSource]);
    this.#pageView.append(
      heading,
      this.#pageHero,
      this.#pageResults,
    );

    const form = element('form', { className: 'identifier-form' });
    this.#identifierInput.type = 'text';
    this.#identifierInput.placeholder = 'PDB / UniProt / AlphaFold';
    this.#identifierInput.autocomplete = 'off';
    this.#identifierInput.spellcheck = false;
    this.#identifierInput.setAttribute('aria-label', 'PDB, UniProt, or AlphaFold identifier');
    const openButton = button('Open', { className: 'load-button' });
    openButton.type = 'submit';
    form.append(this.#identifierInput, openButton);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.#loadIdentifier(this.#identifierInput.value);
    });

    this.#fileInput.type = 'file';
    this.#fileInput.accept = '.cif,.mmcif,.bcif,.pdb,.gro';
    this.#dropZone.append(
      element('strong', {
        className: 'dropzone-title',
        text: 'Drop a structure file here',
      }),
      element('span', { className: 'dropzone-choice' }, [
        document.createTextNode('or '),
        element('span', {
          className: 'dropzone-choose',
          text: 'choose a local file',
        }),
      ]),
      element('span', {
        className: 'dropzone-formats',
        text: 'PDB / CIF / mmCIF / BCIF / GRO',
      }),
    );
    this.#openError.setAttribute('role', 'alert');
    this.#openView.id = 'open-panel';
    this.#openView.setAttribute('role', 'tabpanel');
    this.#openView.setAttribute('aria-labelledby', 'open-tab');
    this.#openView.append(
      element('div', { className: 'page-section-title', text: 'OPEN A STRUCTURE' }),
      element('div', { className: 'open-content' }, [
        form,
        this.#openError,
        element('div', { className: 'open-divider', text: 'or' }),
        this.#dropZone,
        this.#fileInput,
      ]),
    );

    this.#status.setAttribute('role', 'status');
    this.#status.setAttribute('aria-live', 'polite');
    this.#errorBox.setAttribute('role', 'alert');
    this.#retryButton.addEventListener('click', () => void this.#lastLoad?.retry());
    this.#keepButton.addEventListener('click', () => {
      if (!this.#activeLabel || this.#loading || this.#contextLost) return;
      this.#lastLoad = undefined;
      this.#clearError();
      this.#syncControls();
    });
    this.#errorBox.append(this.#errorText, this.#retryButton, this.#keepButton);
    this.#cancelButton.addEventListener('click', () => this.#cancelTask());
    this.#resetButton.addEventListener('click', () => {
      this.#panel.resetViewState();
      this.#resetView();
    });
    this.#downloadButton.addEventListener('click', () => {
      void this.#downloadStructure();
    });
    this.#imageButton.addEventListener('click', () => {
      void this.#downloadImage();
    });
    this.#autoRotateButton.setAttribute('aria-pressed', 'false');
    this.#autoRotateButton.addEventListener('click', () => {
      const enabled = !this.#autoRotate;
      this.#autoRotate = enabled;
      this.#autoRotateButton.setAttribute('aria-pressed', String(enabled));
      void this.#runViewerAction(undefined, 'Auto rotation could not be changed',
        viewer => viewer.setAutoRotate(enabled)).then(success => {
          if (!success && this.#autoRotate === enabled) this.#stopAutoRotate();
        });
    });
    this.#expandButton.setAttribute('aria-pressed', 'false');
    this.#expandButton.addEventListener('click', () => this.#setExpanded(!this.#expanded));
    document.addEventListener('keydown', this.#onViewerKeyDown);

    setHidden(this.#dropOverlay, true);
    setHidden(this.#hoverLabel, true);
    setHidden(this.#errorBox, true);
    setHidden(this.#cancelButton, true);
    setHidden(this.#resetButton, true);
    setHidden(this.#downloadButton, true);
    setHidden(this.#imageButton, true);
    setHidden(this.#autoRotateButton, true);
    setHidden(this.#expandButton, true);
    this.#viewerFrame.setAttribute('aria-label', 'Protein structure viewer');

    const viewerActions = element('div', { className: 'viewer-actions' }, [
      this.#downloadButton,
      this.#imageButton,
      this.#resetButton,
      this.#autoRotateButton,
      this.#expandButton,
    ]);
    const statusLine = element('div', { className: 'status-line' }, [
      this.#status,
      this.#cancelButton,
    ]);
    this.#viewerFrame.append(
      this.#viewerHost,
      this.#dropOverlay,
      statusLine,
      this.#errorBox,
      this.#hoverLabel,
      viewerActions,
    );

    this.#viewerDetectedBar.setAttribute(
      'aria-label',
      'Identifiers detected on this page',
    );
    this.#viewerDetectedBar.append(
      this.#viewerSource,
      this.#viewerDetectedItems,
      this.#viewerScanButton,
    );
    setHidden(this.#viewerDetectedBar, true);
    this.#viewerWorkspace.append(
      this.#viewerDetectedBar,
      this.#viewerFrame,
      this.#panel.inspector,
    );
    setHidden(this.#viewerWorkspace, true);

    this.#viewerWorkspace.id = 'structure-panel';
    this.#viewerWorkspace.setAttribute('role', 'tabpanel');
    this.#viewerWorkspace.setAttribute('aria-labelledby', 'structure-tab');
    this.#pageTab.append(document.createTextNode(' '), this.#structureCount);
    this.#viewStructureButton.id = 'structure-tab';
    this.#viewStructureButton.setAttribute('role', 'tab');
    this.#viewStructureButton.setAttribute('aria-controls', 'structure-panel');
    this.#pageTab.id = 'page-tab';
    this.#pageTab.dataset.section = 'page';
    this.#pageTab.setAttribute('role', 'tab');
    this.#pageTab.setAttribute('aria-controls', 'page-panel');
    this.#openTab.id = 'open-tab';
    this.#openTab.dataset.section = 'open';
    this.#openTab.setAttribute('role', 'tab');
    this.#openTab.setAttribute('aria-controls', 'open-panel');
    const navigation = element('nav', { className: 'top-nav' }, [
      this.#pageTab,
      this.#openTab,
      this.#viewStructureButton,
    ]);
    navigation.setAttribute('aria-label', 'ProtPeek sections');
    navigation.setAttribute('role', 'tablist');

    this.#header.append(navigation);
    const shell = element('main', { className: 'protpeek-app' }, [
      this.#header,
      this.#pageView,
      this.#openView,
      this.#viewerWorkspace,
      this.#options.notice,
      this.#footer,
    ]);
    if (this.#options.scanPdfFile) this.#addPdfPicker(heading, shell);
    heading.append(this.#pageScanButton);
    this.#root.replaceChildren(shell);
    this.#showSection('page');
  }

  #syncTabs(section: PanelSection | 'structure'): void {
    for (const [tab, tabSection] of [
      [this.#pageTab, 'page'], [this.#openTab, 'open'],
      [this.#viewStructureButton, 'structure'],
    ] as const) {
      const active = tabSection === section;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    }
  }

  #showSection(section: PanelSection): void {
    this.#activeSection = section;
    this.#stopAutoRotate();
    this.#setExpanded(false);
    setHidden(this.#pageView, section !== 'page');
    setHidden(this.#openView, section !== 'open');
    setHidden(this.#viewerWorkspace, true);
    this.#syncTabs(section);
  }

  #showViewer(): void {
    setHidden(this.#pageView, true);
    setHidden(this.#openView, true);
    setHidden(this.#viewerWorkspace, false);
    this.#syncTabs('structure');
    requestAnimationFrame(() => this.#viewer.resize());
  }

  #syncControls(): void {
    const hasModel = this.#activeLabel !== undefined;
    const blocked = this.#loading || this.#contextLost || this.#lastLoad !== undefined;
    for (const tab of [this.#pageTab, this.#openTab, this.#viewStructureButton]) {
      tab.setAttribute('aria-busy', String(this.#loading));
    }
    this.#pageTab.disabled = this.#loading;
    this.#openTab.disabled = this.#loading;
    this.#viewStructureButton.disabled = this.#loading || !hasModel;
    this.#viewStructureButton.title = hasModel ? `Showing ${this.#activeLabel}` : '';
    this.#viewerFrame.setAttribute('aria-label', hasModel
      ? `Protein structure viewer, ${this.#activeLabel}` : 'Protein structure viewer');
    this.#panel.setBusy(blocked || this.#expanded);
    this.#viewerHost.inert = blocked;
    // Keep the canvas dimensions for Mol* even when an incomplete render must be hidden.
    this.#viewerHost.style.visibility = !hasModel && !this.#loading ? 'hidden' : '';
    for (const action of [this.#resetButton, this.#autoRotateButton, this.#expandButton,
      this.#downloadButton, this.#imageButton]) {
      setHidden(action, !hasModel);
      action.disabled = blocked || !hasModel;
    }
    this.#syncExports();
  }

  #syncExports(): void {
    const blocked = this.#exporting || this.#loading || this.#contextLost ||
      !this.#activeLabel || this.#lastLoad !== undefined;
    this.#downloadButton.disabled = blocked;
    this.#imageButton.disabled = blocked;
  }

  #setStructureCount(count: number): void {
    this.#structureCount.textContent = String(count);
    this.#structureCount.setAttribute('aria-label', `${count} ${count === 1 ? 'identifier' : 'identifiers'} detected`);
    setHidden(this.#structureCount, count === 0);
  }

  #stopAutoRotate(): void {
    if (!this.#activeLabel && !this.#autoRotate) return;
    this.#autoRotate = false;
    this.#autoRotateButton.setAttribute('aria-pressed', 'false');
    // Share the action queue so a pending enable cannot run after this stop.
    void this.#runViewerAction(undefined, 'Auto rotation could not be stopped',
      viewer => viewer.setAutoRotate(false));
  }

  #setExpanded(expanded: boolean): void {
    if (this.#expanded === expanded) return;
    this.#expanded = expanded;
    this.#viewerFrame.classList.toggle('is-expanded', expanded);
    this.#expandButton.setAttribute('aria-pressed', String(expanded));
    const label = expanded ? 'Collapse viewer' : 'Expand viewer';
    this.#expandButton.setAttribute('aria-label', label);
    this.#expandButton.title = label;
    for (const node of [this.#header, this.#pageView, this.#openView,
      this.#footer, this.#viewerDetectedBar, this.#panel.inspector, this.#options.notice]) {
      if (node !== undefined) node.inert = expanded;
    }
    if (expanded) this.#expandButton.focus();
    requestAnimationFrame(() => this.#viewer.resize());
  }

  #bind(): void {
    for (const scanButton of [this.#pageScanButton, this.#viewerScanButton]) {
      scanButton.addEventListener('click', () => {
        void this.#refreshPageScan();
      });
    }
    this.#pageTab.addEventListener('click', () => this.#showSection('page'));
    this.#openTab.addEventListener('click', () => this.#showSection('open'));
    const tabs = [this.#pageTab, this.#openTab, this.#viewStructureButton];
    for (const tab of tabs) {
      tab.addEventListener('keydown', (event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const enabled = tabs.filter(candidate => !candidate.disabled);
        const index = enabled.indexOf(tab);
        const next = event.key === 'Home' ? enabled[0]
          : event.key === 'End' ? enabled.at(-1)
          : enabled[(index + (event.key === 'ArrowLeft' ? -1 : 1) + enabled.length) % enabled.length];
        if (next === undefined) return;
        if (next === this.#viewStructureButton) this.#showViewer();
        else this.#showSection(next === this.#pageTab ? 'page' : 'open');
        next.focus();
      });
    }
    this.#viewStructureButton.addEventListener('click', () => this.#showViewer());
    this.#dropZone.addEventListener('click', () => this.#fileInput.click());
    this.#fileInput.addEventListener('change', () => {
      const file = this.#fileInput.files?.[0];
      this.#fileInput.value = '';
      if (file !== undefined) void this.#loadFile(file);
    });
    for (const type of ['dragenter', 'dragover', 'dragleave', 'drop'] as const) {
      this.#dropZone.addEventListener(type, (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
    }
    for (const type of ['dragenter', 'dragover'] as const) {
      this.#dropZone.addEventListener(type, () => {
        this.#dropZone.classList.add('is-dragover');
      });
    }
    this.#dropZone.addEventListener('dragleave', () => {
      this.#dropZone.classList.remove('is-dragover');
    });
    this.#dropZone.addEventListener('drop', (event) => {
      this.#dropZone.classList.remove('is-dragover');
      const file = event.dataTransfer?.files[0];
      if (file !== undefined) void this.#loadFile(file);
    });

    for (const type of ['dragenter', 'dragover', 'dragleave', 'drop'] as const) {
      this.#viewerFrame.addEventListener(type, (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
    }
    this.#viewerFrame.addEventListener('dragenter', () => {
      this.#dragDepth += 1;
      setHidden(this.#dropOverlay, false);
    });
    this.#viewerFrame.addEventListener('dragleave', () => {
      this.#dragDepth = Math.max(0, this.#dragDepth - 1);
      if (this.#dragDepth === 0) setHidden(this.#dropOverlay, true);
    });
    this.#viewerFrame.addEventListener('drop', (event) => {
      this.#dragDepth = 0;
      setHidden(this.#dropOverlay, true);
      const file = event.dataTransfer?.files[0];
      if (file !== undefined) void this.#loadFile(file);
    });

    this.#storageListener = (changes, areaName) => {
      if (areaName !== 'session' || this.#windowId === undefined) return;
      const scan = changes[scanStorageKey(this.#windowId)]?.newValue;
      if (!this.readingLocalPdf && !this.#options.scanArticle && this.#isScanPayload(scan)) this.#renderArticleStructures(scan);
      const load = changes[loadStorageKey(this.#windowId)]?.newValue;
      if (this.#isLoadPayload(load)) {
        void this.#consumeLoadPayload(load);
      }
    };
    browser.storage.onChanged.addListener(this.#storageListener);
    window.addEventListener('pagehide', () => this.dispose(), { once: true });
  }

  #applyBackground(background: ViewerBackground): void {
    this.#panel.setBackground(background);
    this.#viewerHost.style.backgroundColor = background === 'black' ? '#000000' : '#ffffff';
    void this.#viewer.setBackground(background)
      .catch((error: unknown) => logger.warn('Could not update the viewer background', error));
  }

  #setBackground(background: ViewerBackground): void {
    this.#applyBackground(background);
    void this.#backgroundPreference.set(background)
      .catch((error: unknown) => logger.warn('Could not save the viewer background preference', error));
  }

  #addPdfPicker(heading: HTMLElement, shell: HTMLElement): void {
    const open = button('Open PDF', {
      className: 'header-action open-pdf-button',
      title: 'Choose a PDF or drop it on the Article tab',
    });
    const input = element('input', { className: 'pdf-file-input' });
    input.type = 'file';
    input.accept = '.pdf,application/pdf';
    input.hidden = true;
    open.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) void this.#scanLocalPdf(file);
    });
    heading.append(open);
    shell.append(input);
    for (const target of [this.#pageView, this.#pageTab]) {
      target.addEventListener('dragover', (event) => {
        if (!event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        if (this.#pageTab.disabled) return;
        event.dataTransfer.dropEffect = 'copy';
        target.classList.add('is-dragover');
      });
      target.addEventListener('dragleave', (event) => {
        if (!event.relatedTarget || !target.contains(event.relatedTarget as Node)) {
          target.classList.remove('is-dragover');
        }
      });
      target.addEventListener('drop', (event) => {
        event.preventDefault();
        target.classList.remove('is-dragover');
        const file = event.dataTransfer?.files[0];
        if (!file || this.#pageTab.disabled || this.#disposed) return;
        if (this.#pageView.hidden) this.#showSection('page');
        void this.#scanLocalPdf(file);
      });
    }
  }

  async #scanLocalPdf(file: File): Promise<void> {
    if (!this.#options.scanPdfFile || this.#disposed) return;
    this.#invalidateScan();
    const generation = this.#articleScanGeneration;
    const isCurrent = () => !this.#disposed && generation === this.#articleScanGeneration;
    this.#localPdfName = file.name || 'Local PDF';
    this.#resetArticleResults();
    try {
      if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
        this.#pageStatus.textContent = 'Choose a PDF file.';
        return;
      }
      if (!file.size) {
        this.#pageStatus.textContent = 'This PDF is empty.';
        return;
      }
      if (this.#activeArticleTabId === undefined) {
        const [tab] = await browser.tabs.query({ active: true, windowId: this.#windowId });
        if (!isCurrent()) return;
        if (tab?.id === undefined) {
          this.#pageStatus.textContent = 'No active tab. Reopen the PDF in an active tab.';
          return;
        }
        this.#activeArticleTabId = tab.id;
      }
      const tabId = this.#activeArticleTabId;
      const payload = await this.#options.scanPdfFile(file, isCurrent);
      if (isCurrent()) this.#renderArticleStructures({ ...payload, tabId });
    } catch {
      if (isCurrent()) this.#pageStatus.textContent = 'Could not read this PDF. Try another file.';
    } finally {
      if (isCurrent()) this.#setScanBusy(false);
    }
  }

  async #refreshPageScan(): Promise<void> {
    if (this.#disposed || this.#windowId === undefined || this.#pageScanButton.disabled) return;
    if (this.readingLocalPdf) {
      this.#invalidateScan();
      this.#resetArticleResults();
    }
    const generation = this.#articleScanGeneration;
    this.#setScanBusy(true);
    try {
      const [activeTab] = await browser.tabs.query({ active: true, windowId: this.#windowId });
      if (this.#disposed || generation !== this.#articleScanGeneration) return;
      if (activeTab?.id === undefined) throw new Error('No active tab is available');
      await this.refreshArticleTab(activeTab.id, this.#windowId, true);
    } catch (error) {
      if (this.#disposed || generation !== this.#articleScanGeneration) return;
      this.#setScanBusy(false);
      this.#showScanError(error);
    }
  }

  /** Only the latest request for this visit can update the panel, including A → B → A. */
  async refreshArticleTab(tabId: number, windowId: number, manual = false): Promise<void> {
    if (this.#disposed || (this.#windowId !== undefined && windowId !== this.#windowId)) return;
    if (this.#activeArticleTabId !== tabId) {
      this.activateArticleTab(tabId);
    } else {
      const local = this.readingLocalPdf;
      if (local && !manual) return;
      this.#invalidateScan();
      if (local) this.#resetArticleResults();
    }
    const generation = this.#articleScanGeneration;
    if (manual) {
      this.#setScanBusy(true);
      if (this.#pageResults.hidden) this.#pageStatus.textContent = 'Scanning this page…';
    }
    const isCurrent = () => !this.#disposed && generation === this.#articleScanGeneration;
    try {
      if (this.#options.scanArticle) {
        // Browsers need the result even when identical data would produce
        // no storage event. The panel owns both the request and its lifetime.
        const payload = await this.#options.scanArticle(tabId, windowId, isCurrent);
        if (!isCurrent()) return;
        if (payload?.tabId !== tabId) throw new Error('Unexpected article scan response');
        this.#renderArticleStructures(payload);
      } else {
        // Zotero delivers its snapshot through the in-memory storage shim.
        const response: unknown = await browser.runtime.sendMessage(
          sidePanelTabActivatedMessage(tabId, windowId),
        );
        if (typeof response !== 'object' || response === null ||
          !('refreshed' in response) || response.refreshed !== true) {
          throw new Error('The active tab could not be scanned');
        }
      }
    } catch (error) {
      if (isCurrent()) this.#showScanError(error);
    } finally {
      if (isCurrent()) this.#setScanBusy(false);
    }
  }

  #showScanError(error: unknown): void {
    if (this.#pageResults.hidden) this.#pageStatus.textContent = 'This page could not be scanned.';
    logger.warn('Could not rescan the active page', error);
  }

  #setScanBusy(busy: boolean): void {
    const label = this.readingLocalPdf ? 'Scan the current page instead'
      : busy ? 'Scanning this page…' : 'Scan this page again';
    this.#pageResults.setAttribute('aria-busy', String(busy));
    for (const scanButton of [this.#pageScanButton, this.#viewerScanButton]) {
      // The refresh action is also the way to leave a running local scan.
      scanButton.disabled = busy && !this.readingLocalPdf;
      scanButton.classList.toggle('is-scanning', scanButton.disabled);
      scanButton.title = label;
      scanButton.setAttribute('aria-label', label);
    }
  }

  async #loadIdentifier(input: string): Promise<void> {
    const identifier = parseStructureIdentifier(input);
    if (identifier === null) {
      this.#openError.textContent =
        'Enter a valid PDB, UniProt, or AlphaFold identifier.';
      this.#showSection('open');
      return;
    }
    this.#openError.textContent = '';
    this.#identifierInput.value = identifier.displayValue;
    const loader: Loader =
      identifier.type === 'pdb'
        ? (signal) => loadRcsbStructure(identifier.canonicalValue, signal)
        : (signal) => loadAlphaFoldStructure(identifier.canonicalValue, signal);
    await this.#beginLoad(
      identifier.displayValue,
      loader,
      `${identifier.type}:${identifier.canonicalValue}`,
    );
  }

  async #loadFile(file: File): Promise<void> {
    this.#openError.textContent = '';
    await this.#beginLoad(file.name, (signal) =>
      loadLocalStructure(file, signal),
    );
  }

  async #beginLoad(
    label: string,
    loader: Loader,
    identifierKey?: string,
  ): Promise<void> {
    if (this.#disposed) return;
    if (this.#contextLost) {
      this.#showViewer();
      return;
    }
    const generation = ++this.#loadGeneration;
    this.#viewerActionGeneration += 1;
    this.#stopAutoRotate();
    this.#setExpanded(false);
    const replacing = this.#activeLabel !== undefined;
    const totalStartedAt = performance.now();
    this.#lastLoad = { label, retry: () => this.#beginLoad(label, loader, identifierKey) };
    this.#loading = true;
    this.#clearError();
    this.#status.textContent = `Loading ${label}…`;
    this.#showViewer();
    this.#syncControls();
    setHidden(this.#hoverLabel, true);
    setHidden(this.#cancelButton, false);
    void this.#viewer
      .withViewer((viewer) => viewer.cancelCurrentTask())
      .catch((error: unknown) => logger.warn('Could not cancel the previous viewer task', error));

    try {
      const result = await this.#coordinator.run(async (signal) => {
        const acquisitionStartedAt = performance.now();
        const acquisition = loader(signal).then((loaded) => ({
          acquisitionMs: performance.now() - acquisitionStartedAt,
          loaded,
        }));
        const [, { acquisitionMs, loaded }] = await Promise.all([
          this.#viewer.prepare(),
          acquisition,
        ]).catch((error: unknown) => {
          // A failed WebGL initialization must also stop the pending download.
          if (!signal.aborted) this.#coordinator.cancel();
          throw error;
        });
        await this.#viewerActionQueue;
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        // Mol* clears the previous scene at the start of load. Only acquisition
        // failures before this point can safely offer to keep the current model.
        this.#activeLabel = undefined;
        this.#activeIdentifierKey = undefined;
        this.#syncDetectedActiveState();
        this.#panel.clear();
        this.#syncControls();
        const viewerResult = await this.#viewer.load(loaded);
        return {
          ...viewerResult,
          label: loaded.label,
          timings: {
            ...viewerResult.timings,
            acquisitionMs,
            totalMs: performance.now() - totalStartedAt,
          },
        };
      });
      if (generation !== this.#loadGeneration) return;
      this.#panel.setMetadata(result.metadata);
      this.#activeLabel = result.label;
      this.#activeIdentifierKey = identifierKey;
      this.#syncDetectedActiveState();
      this.#lastLoad = undefined;
      this.#options.onStructureLoaded?.();
      this.#recordPerformance(label, result.metadata.atomCount, replacing, result.timings);
    } catch (error) {
      if (generation !== this.#loadGeneration) return;
      const loadError = toStructureLoadError(error);
      if (loadError.code === 'aborted') {
        this.#lastLoad = undefined;
        if (!this.#activeLabel) this.#showSection(this.#activeSection);
      } else {
        this.#showLoadFailure(ERROR_MESSAGES[loadError.code] ?? 'The structure could not be opened');
      }
    } finally {
      if (generation === this.#loadGeneration) {
        this.#loading = false;
        this.#status.textContent = '';
        setHidden(this.#cancelButton, true);
        this.#syncControls();
      }
    }
  }

  #showLoadFailure(message: string): void {
    const current = this.#activeLabel ? ` Still showing ${this.#activeLabel}.` : '';
    this.#showError(`Could not open ${this.#lastLoad?.label ?? 'structure'}. ${message}.${current}`);
  }

  #cancelTask(): void {
    this.#loadGeneration += 1;
    this.#viewerActionGeneration += 1;
    this.#coordinator.cancel();
    void this.#viewer
      .withViewer((viewer) => viewer.cancelCurrentTask())
      .catch((error: unknown) => logger.warn('Could not cancel the viewer task', error));
    this.#loading = false;
    if (!this.#contextLost) this.#lastLoad = undefined;
    this.#status.textContent = '';
    setHidden(this.#hoverLabel, true);
    setHidden(this.#cancelButton, true);
    this.#syncControls();
    if (!this.#contextLost && !this.#activeLabel) this.#showSection(this.#activeSection);
  }

  #select(selection: ViewerSelection, focus: boolean): void {
    void this.#runViewerAction(
      undefined,
      'The selection could not be applied',
      (viewer) => {
        viewer.select(selection);
        if (focus) viewer.focusSelection();
      },
    );
  }

  #focusSelection(): void {
    void this.#runViewerAction(
      undefined,
      'The selection could not be focused',
      (viewer) => viewer.focusSelection(),
    );
  }

  #resetView(): void {
    void this.#runViewerAction(
      undefined,
      'The camera could not be reset',
      (viewer) => viewer.resetCamera(),
    );
  }

  async #chainVisible(chain: ChainTarget, visible: boolean): Promise<boolean> {
    const chainId = chainTargetName(chain);
    return await this.#runViewerAction(
      visible ? `Showing chain ${chainId}…` : `Hiding chain ${chainId}…`,
      `Chain ${chainId} visibility could not be changed`,
      (viewer) => viewer.setChainVisible(chain, visible),
    );
  }

  async #isolate(selection: ViewerSelection): Promise<boolean> {
    return await this.#runViewerAction(
      'Isolating selection…',
      'The selection could not be isolated',
      (viewer) => viewer.isolate(selection),
    );
  }

  async #showAll(): Promise<boolean> {
    return await this.#runViewerAction(
      'Restoring structure…',
      'The structure could not be restored',
      async (viewer) => {
        await viewer.showAll();
        viewer.resetCamera();
      },
    );
  }

  async #representation(
    representation: StructureRepresentation,
  ): Promise<boolean> {
    const isSurface = representation === 'surface';
    if (isSurface) {
      setHidden(this.#cancelButton, false);
    }
    try {
      return await this.#runViewerAction(
        isSurface ? 'Computing surface…' : undefined,
        'The representation could not be created',
        (viewer) => viewer.setRepresentation(representation),
      );
    } finally {
      if (isSurface && !this.#loading) {
        setHidden(this.#cancelButton, true);
      }
    }
  }

  async #colorMode(mode: StructureColorMode): Promise<boolean> {
    return await this.#runViewerAction(
      undefined,
      'The color scheme could not be changed',
      (viewer) => viewer.setColorMode(mode),
    );
  }

  async #colorSelection(color: number | null): Promise<boolean> {
    return await this.#runViewerAction(
      undefined,
      'The selection could not be colored',
      (viewer) => viewer.colorSelection(color),
    );
  }

  async #selectionRepresentation(
    representation: SelectionRepresentation,
  ): Promise<boolean> {
    return await this.#runViewerAction(
      representation === 'highlight' ? undefined : 'Updating selection…',
      'The selected-residue style could not be changed',
      (viewer) => viewer.setSelectionRepresentation(representation),
    );
  }

  async #downloadStructure(): Promise<void> {
    if (!this.#activeLabel || this.#downloadButton.disabled || this.#disposed) return;
    const generation = this.#viewerActionGeneration;
    this.#clearError();
    this.#exporting = true;
    this.#syncExports();
    let exported: StructureExport | undefined;
    try {
      const completed = await this.#runViewerAction(
        'Preparing download…',
        'The structure could not be downloaded',
        async (viewer) => {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          if (generation === this.#viewerActionGeneration) exported = viewer.exportCurrentStructure();
        },
      );
      if (!completed || exported === undefined || generation !== this.#viewerActionGeneration) return;
      if (this.#options.saveStructure !== undefined) {
        await this.#options.saveStructure(exported);
        return;
      }

      const url = URL.createObjectURL(
        new Blob([exported.text], { type: exported.mimeType }),
      );
      const anchor = element('a');
      anchor.href = url;
      anchor.download = exported.filename;
      anchor.hidden = true;
      document.body.append(anchor);
      try {
        anchor.click();
      } finally {
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 0);
      }
    } catch (error: unknown) {
      if (generation === this.#viewerActionGeneration) this.#showError('The structure could not be saved', false);
      logger.warn('Could not save the structure', error);
    } finally {
      this.#exporting = false;
      this.#syncExports();
    }
  }

  async #downloadImage(): Promise<void> {
    if (!this.#activeLabel || this.#imageButton.disabled || this.#disposed) return;
    const generation = this.#viewerActionGeneration;
    this.#clearError();
    this.#exporting = true;
    this.#syncExports();
    let exported: StructureImageExport | undefined;
    try {
      const completed = await this.#runViewerAction(
        'Preparing image…',
        'The current view could not be downloaded',
        async (viewer) => {
          exported = await viewer.exportCurrentImage();
        },
      );
      if (!completed || exported === undefined || generation !== this.#viewerActionGeneration) return;
      if (this.#options.saveImage !== undefined) {
        await this.#options.saveImage(exported);
        return;
      }

      const anchor = element('a');
      anchor.href = exported.dataUrl;
      anchor.download = exported.filename;
      anchor.hidden = true;
      document.body.append(anchor);
      try {
        anchor.click();
      } finally {
        anchor.remove();
      }
    } catch (error: unknown) {
      if (generation === this.#viewerActionGeneration) this.#showError('The image could not be saved', false);
      logger.warn('Could not save the image', error);
    } finally {
      this.#exporting = false;
      this.#syncExports();
    }
  }

  async #runViewerAction(
    status: string | undefined,
    errorMessage: string,
    operation: (viewer: StructureViewer) => void | Promise<void>,
  ): Promise<boolean> {
    const generation = this.#viewerActionGeneration;
    const task = this.#viewerActionQueue.then(async () => {
      if (generation !== this.#viewerActionGeneration) {
        throw new StructureLoadError('aborted', 'Action was superseded');
      }
      if (status !== undefined) this.#status.textContent = status;
      await this.#viewer.withViewer(operation);
    });
    this.#viewerActionQueue = task.catch(() => undefined);
    try {
      await task;
      return generation === this.#viewerActionGeneration;
    } catch (error) {
      if (generation !== this.#viewerActionGeneration || this.#contextLost || this.#lastLoad) return false;
      if (!(error instanceof StructureLoadError && error.code === 'aborted')) {
        this.#showError(errorMessage, false);
        logger.warn(errorMessage, error);
      }
      return false;
    } finally {
      if (generation === this.#viewerActionGeneration && status !== undefined && this.#status.textContent === status) {
        this.#status.textContent = '';
      }
    }
  }

  #showError(message: string, retry = true): void {
    this.#errorText.textContent = message;
    setHidden(this.#retryButton, !retry || this.#lastLoad === undefined);
    setHidden(this.#keepButton, !retry || !this.#lastLoad || !this.#activeLabel);
    setHidden(this.#errorBox, false);
  }

  #clearError(): void {
    this.#errorText.textContent = '';
    setHidden(this.#errorBox, true);
  }

  async #readSessionPayloads(): Promise<void> {
    const windowId = this.#windowId;
    if (windowId === undefined) return;
    const scanKey = scanStorageKey(windowId);
    const loadKey = loadStorageKey(windowId);
    const values = await browser.storage.session.get(this.#options.scanArticle ? [loadKey] : [scanKey, loadKey]);
    if (this.#disposed) return;
    const scan = values[scanKey];
    if (!this.readingLocalPdf && !this.#options.scanArticle && this.#isScanPayload(scan)) this.#renderArticleStructures(scan);
    const load = values[loadKey];
    if (this.#isLoadPayload(load)) await this.#consumeLoadPayload(load);
  }

  #renderArticleStructures(payload: ScanPayload): void {
    if (
      this.#activeArticleTabId !== undefined &&
      payload.tabId !== this.#activeArticleTabId
    ) {
      return;
    }
    // Derive both the visible label and the action from the same parsed identifier.
    const identifiers = payload.error !== undefined ? [] : payload.structures.flatMap((structure) => {
      const id = typeof structure?.id === 'string' ? parseStructureIdentifier(structure.id) : null;
      return id && id.type === structure.type ? [id] : [];
    });
    const presentation = pageScanPresentation(identifiers.length, payload.error);
    this.#pageResults.replaceChildren(this.#pageResultsHeading);
    this.#viewerDetectedItems.replaceChildren();
    this.#pageResultsHeading.textContent = presentation.heading;
    this.#setStructureCount(identifiers.length);
    for (const identifier of identifiers) {
      const { displayValue, canonicalValue, type } = identifier;
      const result = button('', { className: 'scan-result' });
      result.append(
        element('span', { className: 'result-id', text: displayValue }),
        element('span', { className: 'result-arrow', text: '›' }),
      );
      const viewerChip = button(displayValue, {
        className: 'viewer-detected-chip',
        title: `Open ${displayValue}`,
      });
      for (const control of [result, viewerChip]) {
        control.setAttribute('aria-label', `Open ${displayValue}`);
        control.dataset.identifierKey = `${type}:${canonicalValue}`;
        control.addEventListener('click', () => void this.#loadIdentifier(canonicalValue));
      }
      this.#pageResults.append(result);
      this.#viewerDetectedItems.append(viewerChip);
    }
    this.#pageStatus.textContent = this.readingLocalPdf && !identifiers.length && !payload.error
      ? 'No identifiers detected in this PDF.' : presentation.status;
    setHidden(this.#pageHero, presentation.showResults);
    setHidden(this.#pageResults, !presentation.showResults);
    setHidden(this.#viewerDetectedBar, !presentation.showResults);
    this.#syncDetectedActiveState();
    this.#setScanBusy(false);
  }

  #syncDetectedActiveState(): void {
    for (const container of [this.#pageResults, this.#viewerDetectedItems]) {
      for (const candidate of container.querySelectorAll<HTMLElement>(
        '[data-identifier-key]',
      )) {
        const active =
          candidate.dataset.identifierKey === this.#activeIdentifierKey;
        candidate.classList.toggle('is-current', active);
        if (active) candidate.setAttribute('aria-current', 'true');
        else candidate.removeAttribute('aria-current');
      }
    }
  }

  async #consumeLoadPayload(payload: LoadPayload): Promise<void> {
    const windowId = this.#windowId;
    if (windowId !== undefined) {
      await browser.storage.session.remove(loadStorageKey(windowId));
    }
    await this.#loadIdentifier(payload.identifier);
  }

  #isScanPayload(value: unknown): value is ScanPayload {
    return (
      typeof value === 'object' &&
      value !== null &&
      Array.isArray((value as { structures?: unknown }).structures) &&
      typeof (value as { tabId?: unknown }).tabId === 'number'
    );
  }

  #isLoadPayload(value: unknown): value is LoadPayload {
    return (
      typeof value === 'object' &&
      value !== null &&
      typeof (value as { identifier?: unknown }).identifier === 'string'
    );
  }

  #recordPerformance(
    label: string,
    atomCount: number,
    replacing: boolean,
    timings: LoadTimings,
  ): void {
    if (!this.#benchmarkEnabled) return;
    const record = this.#performance.record(label, atomCount, replacing, timings);
    Object.assign(globalThis, { __PROTPEEK_LAST_TIMINGS__: record });
  }
}
