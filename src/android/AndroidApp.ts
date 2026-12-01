// SPDX-License-Identifier: MPL-2.0
import { parseStructureIdentifier } from '../structures/identifiers';
import { loadAlphaFoldStructure } from '../structures/loaders/alphafold';
import { LoadCoordinator } from '../structures/loaders/LoadCoordinator';
import { loadLocalStructure } from '../structures/loaders/local';
import { loadRcsbStructure } from '../structures/loaders/rcsb';
import { StructureLoadError } from '../structures/loaders/errors';
import type { LoadedStructureData } from '../structures/types';
import { LazyStructureViewer } from '../viewer/LazyStructureViewer';
import type { StructureViewer, ViewerBackground } from '../viewer/StructureViewer';
import { button, element, setHidden } from '../ui/components/dom';
import { StructurePanel } from '../ui/components/StructurePanel';
import { ViewerBackgroundPreference } from '../ui/viewerBackgroundPreference';
import {
  createSearchClient,
  type SearchResponse, type ProteinResult, type StructureResult,
} from '../search';
import { androidFetch, decodeOpenedFile, MAX_ANDROID_FILE_BYTES, nativeHost, sendExport } from './host';
import { recentStructures, rememberStructure } from './recent';

type Loader = (signal: AbortSignal) => Promise<LoadedStructureData>;
type Screen = 'search' | 'structure';
type SourceFilter = 'all' | StructureResult['source'];
interface ResultContext { kind: 'protein'; protein: ProteinResult; }

function searchGlyph(paths: readonly string[], className = ''): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  if (className) svg.setAttribute('class', className);
  for (const d of paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d); svg.append(path);
  }
  return svg;
}

function icon(label: string, paths: readonly string[], className = ''): HTMLButtonElement {
  const result = button('', { className: `android-icon ${className}`, title: label });
  result.setAttribute('aria-label', label);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d); svg.append(path);
  }
  result.append(svg);
  return result;
}

function issueMessage(error: unknown): string {
  if (error instanceof StructureLoadError) {
    if (error.code === 'webgl-unavailable') return 'The 3D viewer could not start on this device. WebGL may be unavailable.';
    if (error.code === 'file-too-large') return 'This structure exceeds the 32 MB mobile limit.';
    if (error.code === 'not-found') return 'No structure was found for this identifier.';
    if (error.code === 'unsupported-file') return 'Choose a PDB, CIF, mmCIF, BCIF or GRO file.';
    if (error.code === 'invalid-file') return 'This structure could not be parsed or displayed.';
    if (error.code === 'network') return 'The structure service could not be reached. Check your connection and try again.';
  }
  return error instanceof Error ? error.message : 'This action could not be completed.';
}

export class AndroidApp {
  readonly #root: HTMLElement;
  readonly #shell = element('main', { className: 'android-app' });
  readonly #header = element('header', { className: 'android-header' });
  readonly #searchView = element('section', { className: 'android-search' });
  readonly #structureView = element('section', { className: 'android-structure' });
  readonly #searchTab = button('Search', { className: 'android-tab' });
  readonly #structureTab = button('Structure', { className: 'android-tab' });
  readonly #query = element('input', { className: 'android-query' });
  readonly #organism = element('input', { className: 'android-organism' });
  readonly #searchButton = button('Search', { className: 'android-primary' });
  readonly #searchHeader = element('div', { className: 'android-search-header' });
  readonly #searchHeading = element('h1', { text: 'Search UniProt' });
  readonly #organismToggle = button('', { className: 'android-organism-toggle' });
  readonly #organismPanel = element('div', { className: 'android-organism-panel' });
  readonly #organismChip = button('', { className: 'android-organism-chip' });
  readonly #clearQuery = button('', { className: 'android-search-clear' });
  readonly #compactSearch = button('', { className: 'android-compact-search' });
  readonly #fileRow = element('div', { className: 'android-file-row' });
  readonly #results = element('div', { className: 'android-results' });
  readonly #recent = element('section', { className: 'android-recent' });
  readonly #searchStatus = element('p', { className: 'android-search-status' });
  readonly #resultsBack = button('Proteins', { className: 'android-text android-results-back' });
  readonly #loadMore = button('Show more proteins', { className: 'android-secondary android-load-more' });
  readonly #searchClient = createSearchClient();
  readonly #structureCache = new Map<string, { response: SearchResponse; expires: number }>();
  readonly #fileInput = element('input', { className: 'visually-hidden' });
  readonly #frame = element('section', { className: 'viewer-frame android-frame' });
  readonly #host = element('div', { className: 'viewer-host' });
  readonly #modelTitle = element('h1', { className: 'android-model-title' });
  readonly #modelMeta = element('p', { className: 'android-model-meta' });
  readonly #modelNote = element('p', { className: 'android-model-note' });
  readonly #loadStatus = element('p', { className: 'android-load-status' });
  readonly #cancel = button('Cancel', { className: 'android-text' });
  readonly #retry = button('Retry', { className: 'android-text' });
  readonly #hover = element('p', { className: 'hover-label' });
  readonly #rotate = icon('Auto rotate', ['M4 10a8 8 0 1 1 2 8', 'M4 4v6h6']);
  readonly #expand = icon('Expand viewer', ['M8 4H4v4', 'M16 4h4v4', 'M4 16v4h4', 'M20 16v4h-4']);
  readonly #reset = icon('Reset view', ['M3 11a9 9 0 1 1 2.7 7.3', 'M3 5v6h6', 'M9 12h6', 'M12 9v6']);
  readonly #exportButton = icon('Export structure or image', ['M12 3v11', 'M7 10l5 5 5-5', 'M5 18v3h14v-3']);
  readonly #exportMenu = element('div', { className: 'android-export-menu' });
  readonly #toast = element('p', { className: 'android-toast' });
  readonly #viewer: LazyStructureViewer;
  readonly #panel: StructurePanel;
  readonly #coordinator = new LoadCoordinator();
  readonly #resize: ResizeObserver;
  readonly #background: ViewerBackgroundPreference;
  #disposed = false;
  #loaded = false;
  #loading = false;
  #autoRotate = false;
  #expanded = false;
  #screen: Screen = 'search';
  #loadGeneration = 0;
  #actionGeneration = 0;
  #actions: Promise<unknown> = Promise.resolve();
  #lastLoad: (() => Promise<void>) | undefined;
  #searchController: AbortController | undefined;
  #searchGeneration = 0;
  #response: SearchResponse | undefined;
  #context: ResultContext | undefined;
  #previousResponses: Array<{ response: SearchResponse; context: ResultContext | undefined; scrollTop: number }> = [];
  #submittedQuery = '';
  #submittedOrganism = '';
  #sourceFilter: SourceFilter = 'all';
  #toastTimer: number | undefined;

  readonly #fileOpened = (event: Event): void => {
    try { void this.openFile(decodeOpenedFile((event as CustomEvent<unknown>).detail)); }
    catch (error) { this.#notify(issueMessage(error)); }
  };
  readonly #nativeError = (event: Event): void => {
    const detail: unknown = (event as CustomEvent<unknown>).detail;
    const message = typeof detail === 'object' && detail !== null && 'message' in detail && typeof detail.message === 'string'
      ? detail.message : 'The Android file operation could not be completed.';
    this.#notify(message);
  };
  readonly #visibility = (): void => { if (document.hidden) this.#stopRotation(); };
  readonly #pause = (): void => this.#stopRotation();
  readonly #backEvent = (event: Event): void => { if (this.handleBack()) event.preventDefault(); };
  readonly #exportComplete = (event: Event): void => {
    const detail: unknown = (event as CustomEvent<unknown>).detail;
    const name = typeof detail === 'object' && detail !== null && 'filename' in detail && typeof detail.filename === 'string' ? detail.filename : '';
    this.#notify(name ? `Export prepared: ${name}` : 'Export prepared.');
  };
  readonly #keyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      if (this.handleBack()) event.preventDefault();
    } else if (event.key === 'Tab' && this.#expanded) {
      const controls = [...this.#frame.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')].filter(control => control.getClientRects().length > 0);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first && last) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last && first) { event.preventDefault(); first.focus(); }
    }
  };

  constructor(root: HTMLElement) {
    this.#root = root;
    this.#background = new ViewerBackgroundPreference({
      get: keys => Promise.resolve(Object.fromEntries(keys.map(key => [key, this.#readPreference(key)]))),
      set: values => { for (const [key, value] of Object.entries(values)) try { localStorage.setItem(key, String(value)); } catch { /* Optional preference. */ } return Promise.resolve(); },
    });
    this.#viewer = new LazyStructureViewer(this.#host, {
      onSelection: residue => this.#panel.highlightResidue(residue),
      onHover: residue => { this.#hover.textContent = residue === null ? '' : `Chain ${residue.chainId} · ${residue.compId} ${residue.number}${residue.insertionCode}`; this.#hover.hidden = residue === null; },
      onContextLost: () => { this.#stopRotation(); this.#notify('The graphics context was lost. Reopen the structure if it does not recover.'); },
      onContextRestored: () => this.#notify('The graphics context was restored.'),
    });
    this.#panel = new StructurePanel({
      onBackground: background => this.#setBackground(background),
      onChainVisible: (id, visible) => this.#action(viewer => viewer.setChainVisible(id, visible)),
      onColorMode: mode => this.#action(viewer => viewer.setColorMode(mode)),
      onColorSelection: color => this.#action(viewer => viewer.colorSelection(color)),
      onFocusSelection: () => { void this.#action(viewer => viewer.focusSelection()); },
      onIsolate: selection => this.#action(viewer => viewer.isolate(selection)),
      onRepresentation: representation => this.#action(viewer => viewer.setRepresentation(representation)),
      onResetView: () => { void this.#action(viewer => viewer.resetCamera()); },
      onSelect: (selection, focus) => { void this.#action(viewer => { viewer.select(selection); if (focus) viewer.focusSelection(); }); },
      onSelectionRepresentation: representation => this.#action(viewer => viewer.setSelectionRepresentation(representation)),
      onShowAll: () => this.#action(async viewer => { await viewer.showAll(); viewer.resetCamera(); }),
    });
    this.#build();
    this.#resize = new ResizeObserver(() => this.#viewer.resize());
    this.#resize.observe(this.#frame);
    window.addEventListener('protpeek:file-opened', this.#fileOpened);
    window.addEventListener('protpeek:error', this.#nativeError);
    window.addEventListener('protpeek:pause', this.#pause);
    window.addEventListener('protpeek:back', this.#backEvent);
    window.addEventListener('protpeek:export-complete', this.#exportComplete);
    document.addEventListener('visibilitychange', this.#visibility);
    document.addEventListener('keydown', this.#keyDown);
  }

  async initialize(): Promise<void> {
    const background = await this.#background.read();
    if (this.#disposed) return;
    this.#applyBackground(background);
    this.#root.dataset.ready = 'true';
    try {
      const theme = nativeHost()?.getTheme?.();
      if (theme === 'light' || theme === 'dark') document.documentElement.dataset.nativeTheme = theme;
      nativeHost()?.ready();
    } catch (error) { this.#notify(issueMessage(error)); }
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#searchController?.abort(); this.#coordinator.cancel();
    this.#resize.disconnect(); this.#viewer.dispose(); this.#panel.dispose();
    window.removeEventListener('protpeek:file-opened', this.#fileOpened);
    window.removeEventListener('protpeek:error', this.#nativeError);
    window.removeEventListener('protpeek:pause', this.#pause);
    window.removeEventListener('protpeek:back', this.#backEvent);
    window.removeEventListener('protpeek:export-complete', this.#exportComplete);
    document.removeEventListener('visibilitychange', this.#visibility);
    document.removeEventListener('keydown', this.#keyDown);
    window.clearTimeout(this.#toastTimer);
  }

  handleBack(): boolean {
    if (!this.#exportMenu.hidden) { this.#exportMenu.hidden = true; this.#exportButton.setAttribute('aria-expanded', 'false'); return true; }
    if (this.#expanded) { this.#setExpanded(false); this.#expand.focus(); return true; }
    if (this.#screen === 'structure') { this.#show('search'); return true; }
    const previous = this.#previousResponses.pop();
    if (previous) {
      this.#searchController?.abort(); this.#searchGeneration++; this.#searchButton.disabled = false;
      this.#results.inert = false; this.#results.setAttribute('aria-busy', 'false');
      this.#context = previous.context; this.#renderResponse(previous.response);
      this.#searchView.scrollTop = previous.scrollTop; return true;
    }
    return false;
  }

  #build(): void {
    this.#root.dataset.ready = 'false';
    this.#shell.dataset.loading = 'false'; this.#shell.dataset.searchState = 'idle'; this.#frame.dataset.viewerState = 'idle';
    this.#searchTab.id = 'android-search-tab'; this.#structureTab.id = 'android-structure-tab';
    const logo = element('img', { className: 'android-logo' });
    logo.src = new URL('../../public/icon-48.png', import.meta.url).href; logo.alt = 'ProtPeek';
    const brand = element('div', { className: 'android-brand' }, [logo, element('strong', { text: 'ProtPeek' })]);
    const nav = element('nav', { className: 'android-nav' }, [this.#searchTab, this.#structureTab]);
    nav.setAttribute('aria-label', 'ProtPeek views');
    this.#header.append(brand, nav);
    this.#searchTab.onclick = () => this.#show('search');
    this.#structureTab.onclick = () => this.#show('structure');
    this.#query.type = 'search'; this.#query.placeholder = 'Protein, gene or UniProt ID';
    this.#query.id = 'android-query'; this.#organism.id = 'android-organism';
    this.#query.maxLength = 400; this.#query.autocomplete = 'off'; this.#query.spellcheck = false;
    this.#query.setAttribute('aria-label', 'Protein, gene or UniProt ID');
    this.#organism.type = 'search'; this.#organism.placeholder = 'Organism (optional)'; this.#organism.maxLength = 100;
    this.#organism.setAttribute('aria-label', 'Organism filter for protein results');
    this.#clearQuery.id = 'android-clear-query'; this.#clearQuery.setAttribute('aria-label', 'Clear search');
    this.#clearQuery.append(searchGlyph(['M6 6l12 12M6 18L18 6'])); this.#clearQuery.hidden = true;
    this.#clearQuery.onclick = () => { this.#resetSearch(); this.#query.focus(); };
    this.#query.oninput = () => { this.#clearQuery.hidden = !this.#query.value; };
    this.#searchButton.replaceChildren(searchGlyph(['M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M15 15l6 6']));
    this.#searchButton.setAttribute('aria-label', 'Search UniProt');
    const queryRow = element('div', { className: 'android-query-row' }, [this.#query, this.#clearQuery, this.#searchButton]);
    this.#organismToggle.id = 'android-organism-toggle';
    this.#organismToggle.append(searchGlyph(['M4 7h3m4 0h9M4 17h9m4 0h3M11 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0']), element('span', { text: 'Organism' }), searchGlyph(['M6 9l6 6 6-6'], 'android-filter-chevron'));
    this.#organismToggle.setAttribute('aria-controls', 'android-organism-panel'); this.#organismToggle.setAttribute('aria-expanded', 'false');
    this.#organismPanel.id = 'android-organism-panel'; this.#organismPanel.hidden = true;
    this.#organismPanel.append(this.#organism);
    this.#organismToggle.onclick = () => {
      const expanded = this.#organismPanel.hidden;
      this.#organismPanel.hidden = !expanded; this.#organismToggle.setAttribute('aria-expanded', String(expanded));
      if (expanded) this.#organism.focus();
    };
    this.#organismChip.hidden = true; this.#organismChip.setAttribute('aria-label', 'Remove organism filter');
    this.#organism.oninput = () => this.#updateOrganismChip();
    this.#organismChip.onclick = () => { this.#organism.value = ''; this.#updateOrganismChip(); this.#organism.focus(); };
    const filters = element('div', { className: 'android-search-filters' }, [this.#organismToggle, this.#organismChip]);
    const form = element('form', { className: 'android-search-form' }, [queryRow, filters, this.#organismPanel]);
    this.#searchButton.type = 'submit';
    form.onsubmit = event => { event.preventDefault(); void this.#find(); this.#query.blur(); this.#organism.blur(); };
    const open = button('', { className: 'android-open-local' }); open.id = 'android-local-file';
    open.append(element('span', { className: 'android-file-icon' }, [searchGlyph(['M13 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9l-6-6M13 3v6h6M9 14h6M9 17h4'])]), element('span', { className: 'android-file-copy' }, [element('strong', { text: 'Open a structure from a local file' }), element('small', { text: 'PDB / CIF / BCIF / GRO' })]));
    open.onclick = () => {
      try { const host = nativeHost(); if (host) host.openFile(); else this.#fileInput.click(); }
      catch (error) { this.#notify(issueMessage(error)); }
    };
    this.#fileInput.type = 'file'; this.#fileInput.id = 'android-file-input'; this.#fileInput.accept = '.pdb,.cif,.mmcif,.bcif,.gro';
    this.#fileInput.onchange = () => { const file = this.#fileInput.files?.[0]; this.#fileInput.value = ''; if (file) void this.openFile(file); };
    this.#searchStatus.setAttribute('role', 'status'); this.#searchStatus.setAttribute('aria-live', 'polite');
    this.#resultsBack.onclick = () => this.handleBack();
    this.#resultsBack.prepend(searchGlyph(['M14 6l-6 6 6 6']));
    this.#compactSearch.id = 'android-edit-search';
    this.#compactSearch.onclick = () => { this.handleBack(); this.#query.focus(); };
    this.#loadMore.onclick = () => { void this.#findMore(); };
    this.#loadMore.hidden = true;
    this.#fileRow.append(open);
    this.#searchHeader.append(this.#searchHeading, form, this.#compactSearch);
    this.#searchView.append(
      this.#searchHeader, this.#fileRow, this.#resultsBack, this.#searchStatus, this.#results, this.#loadMore, this.#recent, this.#fileInput,
    );
    const modelHeader = element('div', { className: 'android-model-header' }, [this.#modelTitle, this.#modelMeta, this.#modelNote]);
    this.#cancel.onclick = () => this.#cancelLoad();
    this.#retry.onclick = () => { void this.#lastLoad?.(); };
    this.#loadStatus.setAttribute('role', 'status'); this.#loadStatus.setAttribute('aria-live', 'polite');
    const loading = element('div', { className: 'android-loading' }, [this.#loadStatus, this.#cancel, this.#retry]);
    this.#reset.onclick = () => { this.#panel.resetViewState(); void this.#action(viewer => viewer.resetCamera()); };
    this.#rotate.setAttribute('aria-pressed', 'false');
    this.#rotate.onclick = () => { const enabled = !this.#autoRotate; this.#autoRotate = enabled; this.#rotate.setAttribute('aria-pressed', String(enabled)); void this.#action(viewer => viewer.setAutoRotate(enabled)).then(ok => { if (!ok) this.#stopRotation(); }); };
    this.#expand.setAttribute('aria-pressed', 'false'); this.#expand.onclick = () => this.#setExpanded(!this.#expanded);
    this.#exportButton.onclick = () => { this.#exportMenu.hidden = !this.#exportMenu.hidden; this.#exportButton.setAttribute('aria-expanded', String(!this.#exportMenu.hidden)); };
    this.#exportButton.setAttribute('aria-expanded', 'false');
    for (const [label, format, share] of [
      ['Save CIF', 'cif', false], ['Share CIF', 'cif', true], ['Save PNG', 'png', false], ['Share PNG', 'png', true],
    ] as const) {
      const action = button(label, { className: 'android-export-action' }); action.dataset.exportFormat = format; action.dataset.exportAction = share ? 'share' : 'save'; action.onclick = () => { void this.#export(format, share); }; this.#exportMenu.append(action);
    }
    this.#exportMenu.setAttribute('aria-label', 'Export visible structure or image');
    const tools = element('div', { className: 'android-tools' }, [this.#reset, this.#rotate, this.#expand, this.#exportButton]);
    this.#hover.hidden = true; this.#exportMenu.hidden = true;
    this.#frame.append(this.#host, loading, this.#hover, tools, this.#exportMenu);
    this.#structureView.append(modelHeader, this.#frame, this.#panel.inspector);
    this.#toast.setAttribute('role', 'status'); this.#toast.hidden = true;
    this.#shell.append(this.#header, this.#searchView, this.#structureView, this.#toast);
    this.#root.replaceChildren(this.#shell);
    this.#renderRecent(); this.#updateSearchLayout(); this.#show('search'); this.#updateActions();
    setHidden(this.#cancel, true); setHidden(this.#retry, true); setHidden(this.#resultsBack, true);
  }

  #readPreference(key: string): string | undefined { try { return localStorage.getItem(key) ?? undefined; } catch { return undefined; } }
  #resetSearch(): void {
    this.#searchController?.abort(); this.#searchGeneration++;
    this.#query.value = ''; this.#submittedQuery = ''; this.#submittedOrganism = '';
    this.#context = undefined; this.#response = undefined; this.#previousResponses = []; this.#sourceFilter = 'all';
    this.#searchStatus.remove(); this.#searchStatus.textContent = ''; this.#results.replaceChildren();
    this.#results.before(this.#searchStatus); this.#results.inert = false; this.#results.setAttribute('aria-busy', 'false');
    this.#resultsBack.hidden = true; this.#loadMore.hidden = true; this.#loadMore.disabled = false; this.#searchButton.disabled = false;
    this.#shell.dataset.searchState = 'idle'; this.#searchView.scrollTop = 0; this.#updateSearchLayout();
  }
  #updateOrganismChip(): void {
    const value = this.#organism.value.trim();
    this.#organismChip.replaceChildren(element('span', { text: value }), searchGlyph(['M6 6l12 12M6 18L18 6']));
    this.#organismChip.hidden = !value;
  }
  #updateSearchLayout(): void {
    const selected = this.#context !== undefined;
    const home = !selected && !this.#submittedQuery;
    this.#shell.dataset.searchStep = selected ? 'structures' : home ? 'home' : 'proteins';
    this.#searchHeading.hidden = selected;
    const form = this.#searchHeader.querySelector('form');
    if (form) form.hidden = selected;
    this.#compactSearch.hidden = !selected;
    this.#compactSearch.replaceChildren(searchGlyph(['M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M15 15l6 6']), element('span', { className: 'android-query-value', text: this.#submittedQuery }), element('span', { className: 'android-edit-label', text: 'Edit' }));
    this.#compactSearch.setAttribute('aria-label', `Edit search for ${this.#submittedQuery}`);
    this.#fileRow.hidden = !home; this.#recent.hidden = !home;
    this.#clearQuery.hidden = !this.#query.value;
    this.#updateOrganismChip();
  }
  #focusResults(): void {
    const heading = this.#results.querySelector<HTMLElement>('h2');
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  }
  #applyBackground(background: ViewerBackground): void { this.#panel.setBackground(background); void this.#viewer.setBackground(background).catch(error => this.#notify(issueMessage(error))); }
  #setBackground(background: ViewerBackground): void { this.#applyBackground(background); void this.#background.set(background).catch(() => undefined); }
  #notify(message: string): void { this.#toast.textContent = message; this.#toast.hidden = false; window.clearTimeout(this.#toastTimer); this.#toastTimer = window.setTimeout(() => { this.#toast.hidden = true; }, 6_000); }
  #show(screen: Screen): void {
    if (screen === 'structure' && !this.#loaded && !this.#loading) return;
    if (screen === 'search') { this.#stopRotation(); this.#setExpanded(false); if (this.#loading) this.#cancelLoad(); }
    this.#screen = screen; this.#shell.dataset.screen = screen; this.#searchView.hidden = screen !== 'search'; this.#structureView.hidden = screen !== 'structure';
    this.#searchTab.setAttribute('aria-current', screen === 'search' ? 'page' : 'false');
    this.#structureTab.setAttribute('aria-current', screen === 'structure' ? 'page' : 'false');
    if (screen === 'structure') requestAnimationFrame(() => this.#viewer.resize());
  }
  #updateActions(): void { this.#shell.dataset.loading = String(this.#loading); this.#structureTab.disabled = !this.#loaded && !this.#loading; for (const action of [this.#reset, this.#rotate, this.#expand, this.#exportButton]) action.disabled = !this.#loaded || this.#loading; }
  #stopRotation(): void {
    this.#autoRotate = false; this.#rotate.setAttribute('aria-pressed', 'false');
    this.#actions = this.#actions.catch(() => undefined).then(() => this.#viewer.withViewer(viewer => viewer.setAutoRotate(false))).catch(() => undefined);
  }
  #setExpanded(expanded: boolean): void {
    this.#expanded = expanded; this.#frame.classList.toggle('is-expanded', expanded);
    this.#expand.setAttribute('aria-pressed', String(expanded)); this.#expand.setAttribute('aria-label', expanded ? 'Collapse viewer' : 'Expand viewer');
    this.#header.inert = expanded; this.#panel.inspector.inert = expanded;
    requestAnimationFrame(() => this.#viewer.resize());
  }

  async #find(): Promise<void> {
    const query = this.#query.value.trim();
    if (query.length < 2) { this.#searchStatus.textContent = 'Enter a protein, gene or UniProt ID.'; return; }
    this.#previousResponses = [];
    this.#sourceFilter = 'all';
    this.#submittedQuery = query; this.#submittedOrganism = this.#organism.value.trim();
    this.#searchView.scrollTop = 0;
    await this.#runSearch(query, signal => this.#searchClient.searchProteins(query, { signal, organism: this.#submittedOrganism, limit: 20 }));
  }
  async #findMore(): Promise<void> {
    const previous = this.#response, cursor = previous?.nextCursor;
    if (!previous || !cursor || this.#context || this.#shell.dataset.searchState === 'loading') return;
    await this.#runSearch(this.#submittedQuery, async signal => {
      const page = await this.#searchClient.searchProteins(this.#submittedQuery, { signal, organism: this.#submittedOrganism, limit: 20, cursor });
      const proteins = [...new Map([...previous.proteins, ...page.proteins].map(protein => [protein.accession, protein])).values()];
      // Keep the cursor on failure so a transient service error does not strand the list.
      return page.state === 'unavailable'
        ? { ...previous, state: 'partial', issues: page.issues }
        : { ...page, proteins };
    });
  }
  async #runSearch(label: string, request: (signal: AbortSignal) => Promise<SearchResponse>, context?: ResultContext): Promise<void> {
    this.#searchController?.abort(); const controller = new AbortController(); this.#searchController = controller;
    this.#context = context;
    this.#updateSearchLayout();
    const generation = ++this.#searchGeneration;
    this.#shell.dataset.searchState = 'loading';
    this.#searchStatus.textContent = `Searching ${label}…`; this.#results.inert = true;
    this.#results.setAttribute('aria-busy', 'true'); this.#loadMore.disabled = true;
    this.#resultsBack.hidden = this.#previousResponses.length === 0;
    try {
      const response = await request(controller.signal);
      if (generation !== this.#searchGeneration || this.#disposed) return;
      this.#renderResponse(response);
    } catch (error) {
      if (generation === this.#searchGeneration && !controller.signal.aborted && !this.#disposed) { this.#searchStatus.textContent = `Search could not be completed. ${issueMessage(error)}`; this.#shell.dataset.searchState = 'unavailable'; }
    } finally {
      if (generation === this.#searchGeneration) { this.#results.inert = false; this.#results.setAttribute('aria-busy', 'false'); this.#loadMore.disabled = false; this.#focusResults(); }
    }
  }
  #renderResponse(response: SearchResponse): void {
    this.#shell.dataset.searchState = response.state;
    this.#response = response; this.#searchStatus.remove(); this.#results.replaceChildren();
    this.#updateSearchLayout();
    this.#resultsBack.hidden = this.#previousResponses.length === 0;
    const count = this.#context ? response.structures.length : response.proteins.length;
    const empty = this.#context ? 'No structures could be confirmed for this UniProt entry.' : 'No matching UniProt entries.';
    const total = response.totalProteins;
    this.#searchStatus.textContent = response.state === 'unavailable' ? 'Search services are currently unavailable.' : count === 0 && response.state === 'partial' ? 'No results could be confirmed. Some sources could not be reached.' : count === 0 ? empty : this.#context ? `${count} structures` : `${count}${total !== undefined && total > count ? ` of ${total.toLocaleString()}` : ''} proteins`;
    if (this.#context) {
      const protein = this.#context.protein;
      const meta = element('div', { className: 'android-selected-meta' }, [element('span', { className: 'android-accession', text: protein.accession })]);
      if (protein.sequenceLength) meta.append(element('span', { text: `${protein.sequenceLength} aa` }));
      if (protein.reviewed) meta.append(element('span', { className: 'android-reviewed', text: 'Reviewed' }));
      const title = element('h2', { className: 'android-context-title', text: protein.gene ?? protein.title });
      if (protein.gene) title.append(element('span', { className: 'android-selected-name', text: protein.title }));
      this.#results.append(element('div', { className: 'android-selected-protein' }, [
        title, element('p', { className: 'android-protein-organism', text: protein.organism.name }), meta,
      ]));
    }
    if (count > 0) this.#results.append(element('div', { className: 'android-results-heading' }, [element('h2', { text: this.#context ? 'Structures' : 'Proteins' }), this.#searchStatus]));
    else this.#results.append(this.#searchStatus);
    for (const issue of response.issues) this.#results.append(element('p', { className: 'android-search-issue', text: `${issue.source}: ${issue.message}` }));
    if (this.#context) {
      const filters = element('nav', { className: 'android-source-filters' });
      filters.setAttribute('aria-label', 'Structure source');
      for (const [source, label] of [['all', 'All'], ['pdb', 'PDB'], ['alphafold', 'AlphaFold']] as const) {
        const total = response.structures.filter(item => source === 'all' || item.source === source).length;
        const filter = button('', { className: 'android-source-filter' });
        filter.dataset.sourceFilter = source;
        filter.append(element('span', { text: label }), element('span', { className: 'android-filter-count', text: String(total) }));
        filter.setAttribute('aria-pressed', String(this.#sourceFilter === source));
        filter.onclick = () => {
          this.#sourceFilter = source;
          for (const control of filters.querySelectorAll<HTMLButtonElement>('button')) control.setAttribute('aria-pressed', String(control.dataset.sourceFilter === source));
          for (const group of this.#results.querySelectorAll<HTMLElement>('.android-result-group')) group.hidden = source !== 'all' && group.dataset.source !== source;
          const empty = this.#results.querySelector<HTMLElement>('.android-filter-empty');
          if (empty) empty.hidden = response.structures.some(item => source === 'all' || item.source === source);
        };
        filters.append(filter);
      }
      this.#results.append(filters);
      this.#appendGroup('PDB', response.structures.filter(item => item.source === 'pdb'), item => this.#structureCard(item), 'pdb');
      this.#appendGroup('AlphaFold DB', response.structures.filter(item => item.source === 'alphafold'), item => this.#structureCard(item), 'alphafold');
      const filterEmpty = element('p', { className: 'android-filter-empty', text: 'No structures from this source in the current results.' });
      filterEmpty.hidden = response.structures.some(item => this.#sourceFilter === 'all' || item.source === this.#sourceFilter);
      this.#results.append(filterEmpty);
      if (response.hasMore) this.#results.append(element('p', { className: 'android-results-note', text: 'Showing the first available structures for this entry.' }));
    } else {
      for (const protein of response.proteins) this.#results.append(this.#proteinCard(protein));
    }
    this.#loadMore.hidden = Boolean(this.#context) || !response.nextCursor;
    this.#loadMore.disabled = false;
    if (!this.#results.inert) this.#focusResults();
  }
  #appendGroup<T>(title: string, items: readonly T[], make: (item: T) => HTMLElement, source: StructureResult['source']): void {
    if (!items.length) return;
    const section = element('section', { className: 'android-result-group' }, [element('h2', { text: title })]);
    section.dataset.source = source; section.hidden = this.#sourceFilter !== 'all' && this.#sourceFilter !== source;
    for (const item of items) section.append(make(item)); this.#results.append(section);
  }
  #proteinCard(item: ProteinResult): HTMLElement {
    const card = element('article', { className: 'android-result android-protein-result' });
    card.dataset.kind = 'protein'; card.dataset.id = item.accession;
    const action = button('', { className: 'android-result-action android-protein-choice' });
    action.setAttribute('aria-label', `${item.gene ? `${item.gene}, ` : ''}${item.title}, ${item.organism.name}, ${item.accession}. Find structures`);
    const title = element('span', { className: 'android-protein-name', text: item.title });
    const heading = element('span', { className: 'android-protein-heading' });
    if (item.gene) heading.append(element('strong', { text: item.gene }));
    if (item.reviewed) heading.append(element('span', { className: 'android-reviewed', text: 'Reviewed', title: 'Reviewed UniProt entry' }));
    const meta = element('span', { className: 'android-protein-meta' }, [element('span', { className: 'android-accession', text: item.accession })]);
    if (item.sequenceLength) meta.append(element('span', { text: `${item.sequenceLength} aa` }));
    action.append(heading, title, element('span', { className: 'android-protein-organism', text: item.organism.name }), meta, searchGlyph(['M9 6l6 6-6 6'], 'android-protein-arrow'));
    action.onclick = () => {
      if (this.#response) this.#previousResponses.push({ response: this.#response, context: this.#context, scrollTop: this.#searchView.scrollTop });
      this.#searchView.scrollTop = 0;
      this.#sourceFilter = 'all';
      void this.#runSearch(item.title, async signal => {
        const cached = this.#structureCache.get(item.accession);
        if (cached && cached.expires > Date.now()) return structuredClone(cached.response);
        const response = await this.#searchClient.structuresForProtein(item, { signal, limit: 20 });
        if (!signal.aborted && response.state === 'complete') {
          this.#structureCache.delete(item.accession);
          this.#structureCache.set(item.accession, { response: structuredClone(response), expires: Date.now() + 300_000 });
          const oldest = this.#structureCache.keys().next().value;
          if (this.#structureCache.size > 20 && oldest !== undefined) this.#structureCache.delete(oldest);
        }
        return response;
      }, { kind: 'protein', protein: item });
    };
    card.append(action); return card;
  }
  #structureCard(item: StructureResult): HTMLElement {
    const predicted = item.source === 'alphafold';
    const card = element('article', { className: 'android-result' }, [
      element('div', { className: 'android-result-top' }, [element('h3', { className: 'android-structure-id', text: item.identifier }), element('span', { className: 'android-result-tag', text: predicted ? 'Predicted' : 'Experimental' })]),
      element('p', { className: 'android-structure-name', text: item.title }),
    ]);
    card.dataset.kind = 'structure'; card.dataset.id = item.identifier; card.dataset.source = item.source;
    const method = item.method === 'X-RAY DIFFRACTION' ? 'X-ray diffraction' : item.method === 'ELECTRON MICROSCOPY' ? 'Electron microscopy' : item.method;
    const facts = element('div', { className: 'android-structure-facts' });
    if (predicted || method) facts.append(element('span', { text: predicted ? 'Predicted model' : method ?? '' }));
    if (!predicted && item.resolution) facts.append(element('span', { className: 'android-resolution', text: `${item.resolution} Å` }));
    const action = button('Open', { className: 'android-result-action' }); action.setAttribute('aria-label', `Open structure ${item.identifier}`);
    action.onclick = () => { void this.openIdentifier(item.identifier); };
    card.append(element('div', { className: 'android-structure-bottom' }, [facts, action])); return card;
  }
  #renderRecent(): void {
    this.#recent.replaceChildren(); const values = recentStructures();
    if (!values.length) return;
    this.#recent.append(element('h2', { text: 'Recent structures' }));
    const grid = element('div', { className: 'android-recent-grid' });
    for (const item of values) {
      const action = button('', { className: 'android-recent-entry', title: item.label });
      action.append(element('span', { className: 'android-recent-id', text: item.identifier }));
      if (item.label !== item.identifier) action.append(element('span', { className: 'android-recent-label', text: item.label }));
      action.append(element('small', { text: parseStructureIdentifier(item.identifier)?.type === 'pdb' ? 'PDB' : 'AlphaFold' }));
      action.setAttribute('aria-label', `Reopen structure ${item.identifier}. Internet connection required.`);
      action.onclick = () => { void this.openIdentifier(item.identifier); }; grid.append(action);
    }
    this.#recent.append(grid);
  }

  async openIdentifier(input: string): Promise<void> {
    const identifier = parseStructureIdentifier(input);
    if (!identifier) { this.#notify('Enter a valid PDB, UniProt or AlphaFold identifier.'); return; }
    const loader: Loader = identifier.type === 'pdb'
      ? signal => loadRcsbStructure(identifier.canonicalValue, signal, androidFetch)
      : signal => loadAlphaFoldStructure(identifier.canonicalValue, signal, androidFetch);
    await this.#load(identifier.displayValue, loader, identifier.displayValue);
  }
  async openFile(file: File): Promise<void> {
    if (file.size > MAX_ANDROID_FILE_BYTES) { this.#notify('Choose a structure smaller than 32 MB.'); return; }
    await this.#load(file.name, signal => loadLocalStructure(file, signal));
  }
  async #load(label: string, loader: Loader, remoteIdentifier?: string): Promise<void> {
    const generation = ++this.#loadGeneration; this.#actionGeneration++;
    this.#stopRotation(); this.#setExpanded(false); this.#loading = true;
    this.#lastLoad = () => this.#load(label, loader, remoteIdentifier);
    this.#frame.dataset.viewerState = 'loading'; this.#loadStatus.dataset.error = 'false';
    this.#loadStatus.textContent = `Opening ${label}…`; this.#cancel.hidden = false; this.#retry.hidden = true;
    this.#panel.setBusy(true); this.#updateActions(); this.#show('structure');
    void this.#viewer.withViewer(viewer => viewer.cancelCurrentTask()).catch(() => undefined);
    try {
      const result = await this.#coordinator.run(async signal => {
        const [data] = await Promise.all([loader(signal), this.#viewer.prepare()]);
        const bytes = typeof data.data === 'string' ? new Blob([data.data]).size : data.data.byteLength;
        if (bytes > MAX_ANDROID_FILE_BYTES) throw new StructureLoadError('file-too-large', 'Choose a structure smaller than 32 MB.');
        await this.#actions.catch(() => undefined);
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        this.#loaded = false; this.#panel.clear();
        const result = await this.#viewer.load(data);
        return { ...result, data };
      });
      if (generation !== this.#loadGeneration || this.#disposed) return;
      this.#loaded = true; this.#panel.setMetadata(result.metadata);
      this.#frame.dataset.viewerState = 'ready'; this.#structureView.dataset.identifier = label;
      this.#modelTitle.textContent = label;
      this.#modelMeta.textContent = `${result.metadata.atomCount.toLocaleString()} atoms · ${result.metadata.chains.length} chains · ${result.metadata.source.kind === 'alphafold' ? 'AlphaFold prediction' : result.metadata.source.kind === 'pdb' ? 'PDB structure' : 'Local file'}`;
      this.#modelNote.textContent = result.metadata.source.kind === 'alphafold' ? 'Predicted model. Confidence is not experimental validation.' : result.data.format === 'gro' ? 'GRO: first frame only; chains and bonds are inferred.' : '';
      this.#loadStatus.textContent = ''; this.#lastLoad = undefined;
      if (remoteIdentifier) { rememberStructure(remoteIdentifier, label); this.#renderRecent(); }
    } catch (error) {
      if (generation === this.#loadGeneration && !(error instanceof StructureLoadError && error.code === 'aborted') && !(error instanceof DOMException && error.name === 'AbortError')) {
        this.#loadStatus.textContent = issueMessage(error); this.#retry.hidden = false;
        this.#loadStatus.dataset.error = 'true'; this.#frame.dataset.viewerState = 'error';
      }
    } finally {
      if (generation === this.#loadGeneration) { this.#loading = false; this.#cancel.hidden = true; this.#panel.setBusy(false); this.#updateActions(); }
    }
  }
  #cancelLoad(): void {
    this.#loadGeneration++; this.#actionGeneration++; this.#coordinator.cancel(); this.#loading = false;
    this.#lastLoad = undefined;
    void this.#viewer.withViewer(viewer => viewer.cancelCurrentTask()).catch(() => undefined);
    this.#cancel.hidden = true; this.#retry.hidden = true; this.#loadStatus.textContent = '';
    this.#frame.dataset.viewerState = this.#loaded ? 'ready' : 'idle'; this.#loadStatus.dataset.error = 'false';
    this.#panel.setBusy(false); this.#updateActions();
    if (!this.#loaded && this.#screen === 'structure') this.#show('search');
  }
  async #action(operation: (viewer: StructureViewer) => void | Promise<void>): Promise<boolean> {
    if (!this.#loaded || this.#loading || this.#disposed) return false;
    const generation = this.#actionGeneration;
    const task = this.#actions.then(async () => {
      if (generation !== this.#actionGeneration || this.#disposed) throw new StructureLoadError('aborted', 'Action cancelled');
      await this.#viewer.withViewer(operation);
    });
    this.#actions = task.catch(() => undefined);
    try { await task; return true; }
    catch (error) { if (!(error instanceof StructureLoadError && error.code === 'aborted')) this.#notify(issueMessage(error)); return false; }
  }
  async #export(format: 'png' | 'cif', share: boolean): Promise<void> {
    this.#exportMenu.hidden = true; this.#exportButton.setAttribute('aria-expanded', 'false');
    this.#stopRotation();
    await this.#action(async viewer => {
      if (format === 'cif') {
        const file = viewer.exportCurrentStructure();
        if (new Blob([file.text]).size > MAX_ANDROID_FILE_BYTES) throw new Error('This export exceeds the 32 MB mobile limit.');
        sendExport({ filename: file.filename, mimeType: file.mimeType, text: file.text }, share);
      } else {
        const file = await viewer.exportCurrentImage();
        const base64 = file.dataUrl.split(',')[1];
        if (!base64) throw new Error('This image could not be exported.');
        if (base64.length > Math.ceil(MAX_ANDROID_FILE_BYTES / 3) * 4) throw new Error('This export exceeds the 32 MB mobile limit.');
        sendExport({ filename: file.filename, mimeType: file.mimeType, base64 }, share);
      }
    });
  }
}
