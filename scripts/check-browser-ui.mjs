// SPDX-License-Identifier: MPL-2.0
// Render the built Chrome/Firefox UI in Chromium over local HTTP. Extension APIs
// are stubbed; this checks real DOM/WebGL/PNG behavior, not native installation.
// Requires Node 24 and Google Chrome (CHROME_PATH may select another Chromium).
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import { articleFixture } from '../tests/fixtures/articlePdf.ts';

const ROOT = resolve(import.meta.dirname, '..');
const OUTPUT = join(ROOT, '.output/ui-check');
const FIXTURE = join(ROOT, 'tests/fixtures/minimal.pdb');
const GRO_FIXTURE = join(ROOT, 'tests/fixtures/minimal-two-frame.gro');
const CHROME_REVIEWS_URL = 'https://chromewebstore.google.com/detail/protpeek-%E2%80%93-protein-struct/mjiidagjpbabdncmgpabcijgndnbemck/reviews?hl=fr';
const FIREFOX_REVIEWS_URL = 'https://addons.mozilla.org/firefox/addon/protpeek/reviews/';
const require = createRequire(import.meta.url);
const { CIF } = require('molstar/lib/commonjs/mol-io/reader/cif.js');
const report = {
  mode: 'Chromium rendering of HTTP-hosted builds with extension API stubs',
  checks: [],
  screenshots: [],
  exceptions: [],
};

const extensionStub = `(() => {
  globalThis.__UI_CHECK_DOCUMENT__ = Math.random();
  const event = () => {
    const listeners = new Set();
    return {
      addListener(listener) { listeners.add(listener); },
      removeListener(listener) { listeners.delete(listener); },
      emit(...args) { for (const listener of listeners) listener(...args); },
    };
  };
  const key = 'protpeek-ui-check-storage';
  const read = () => JSON.parse(localStorage.getItem(key) || '{}');
  const article = globalThis.__UI_ARTICLE__ = { activeId: 21, results: {}, scanned: [] };
  const tab = id => ({ id, url: article.url, active: id === article.activeId, windowId: 1, status: 'complete' });
  const api = {
    runtime: { id: 'protpeek-ui-check', onMessage: event(), sendMessage: async () => ({ refreshed: false }) },
    windows: { getCurrent: async () => ({ id: 1 }) },
    tabs: {
      create: async ({ url }) => { globalThis.__UI_CHECK_REVIEW_URL__ = url; return {}; },
      query: async () => [tab(article.activeId)], get: async id => tab(id),
      onActivated: event(), onUpdated: event(),
    },
    scripting: {
      async executeScript({ target, files }) {
        if (target.tabId !== article.activeId || files[0] !== '/article-scan.js') {
          throw new Error('Unexpected article scan target');
        }
        article.scanned.push(target.tabId);
        const result = article.results[target.tabId] ?? [];
        if (article.holdNext) {
          article.holdNext = false;
          await new Promise(resolve => { article.release = resolve; });
        }
        return [{ result }];
      },
    },
    storage: {
      onChanged: event(),
      session: { get: async () => ({}), remove: async () => {} },
      local: {
        get: async (keys) => Object.fromEntries(keys.filter((key) => key in read()).map((key) => [key, read()[key]])),
        set: async (values) => localStorage.setItem(key, JSON.stringify({ ...read(), ...values })),
      },
    },
  };
  globalThis.browser = api;
  globalThis.chrome = api;
  const originalClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download && this.href.startsWith('data:image/png')) {
      globalThis.__UI_CHECK_PNG__ = this.href;
      return;
    }
    if (this.download && this.href.startsWith('blob:')) {
      const filename = this.download;
      globalThis.__UI_CHECK_STRUCTURE__ = fetch(this.href).then(async response => ({
        filename, text: await response.text(),
      }));
      return;
    }
    return originalClick.call(this);
  };
})();`;

class Cdp {
  #socket;
  #nextId = 0;
  #pending = new Map();
  #events = new Map();

  constructor(socket) {
    this.#socket = socket;
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (message.id !== undefined) {
        const pending = this.#pending.get(message.id);
        if (pending === undefined) return;
        this.#pending.delete(message.id);
        globalThis.clearTimeout(pending.timeout);
        if (message.error) pending.reject(new Error(JSON.stringify(message.error)));
        else pending.resolve(message.result);
      } else {
        for (const listener of this.#events.get(message.method) ?? []) listener(message.params);
      }
    });
  }

  static async connect(url) {
    const socket = new globalThis.WebSocket(url);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    return new Cdp(socket);
  }

  on(method, listener) {
    const listeners = this.#events.get(method) ?? [];
    listeners.push(listener);
    this.#events.set(method, listeners);
  }

  call(method, params = {}) {
    const id = ++this.#nextId;
    return new Promise((resolve, reject) => {
      const timeout = globalThis.setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 30_000);
      this.#pending.set(id, { resolve, reject, timeout });
      this.#socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.call('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    return result.result.value;
  }

  close() { this.#socket.close(); }
}

async function waitFor(client, expression, label, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await client.evaluate(expression)) return;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function settled(client) {
  await client.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
}

async function reload(client) {
  const previous = await client.evaluate('globalThis.__UI_CHECK_DOCUMENT__');
  await client.call('Page.reload');
  await waitFor(client, `globalThis.__UI_CHECK_DOCUMENT__ !== ${JSON.stringify(previous)}
    && document.readyState === 'complete' && document.querySelector('#page-tab') !== null`, 'fresh panel document');
}

async function screenshot(client, name) {
  await settled(client);
  const { data } = await client.call('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(OUTPUT, `${name}.png`), Buffer.from(data, 'base64'));
  report.screenshots.push(`${name}.png`);
}

async function layout(client, label, selector) {
  const result = await client.evaluate(`(() => {
    const controls = [...document.querySelectorAll(${JSON.stringify(selector)})];
    const outside = controls.filter(el => {
      const rect = el.getBoundingClientRect();
      return rect.width > 1 && rect.height > 1 && (rect.left < -1 || rect.right > innerWidth + 1);
    }).map(el => el.getAttribute('aria-label') || el.textContent.trim() || el.className);
    return {
      width: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      shellScrollWidth: document.querySelector('.protpeek-app')?.scrollWidth ?? 0,
      outside,
    };
  })()`);
  assert.ok(result.scrollWidth <= result.width + 1, `${label}: horizontal document overflow: ${JSON.stringify(result)}`);
  assert.ok(result.bodyScrollWidth <= result.width + 1, `${label}: body overflow: ${JSON.stringify(result)}`);
  assert.ok(result.shellScrollWidth <= result.width + 1, `${label}: shell overflow: ${JSON.stringify(result)}`);
  assert.deepEqual(result.outside, [], `${label}: controls exceed the viewport`);
  report.checks.push({ name: label, ...result });
}

async function click(client, selector) {
  assert.equal(await client.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el || el.disabled || el.getBoundingClientRect().width === 0) return false;
    el.click(); return true;
  })()`), true, `Control is missing, hidden or disabled: ${selector}`);
}

async function openFixture(client, fixture = FIXTURE) {
  await click(client, '#open-tab');
  await client.evaluate('document.querySelector("input[type=file]").value = ""');
  const { root } = await client.call('DOM.getDocument');
  const { nodeId } = await client.call('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' });
  assert.ok(nodeId, 'Local structure file input is missing');
  await client.call('DOM.setFileInputFiles', { nodeId, files: [fixture] });
  await waitFor(client, `(() => {
    const canvas = document.querySelector('.viewer-host canvas');
    const reset = document.querySelector('.viewer-actions .viewer-button[title="Reset view"]');
    return canvas && canvas.width > 0 && canvas.height > 0 && reset && !reset.hidden && !reset.disabled;
  })()`, 'local structure and Mol* WebGL canvas', 30_000);
  assert.equal(await client.evaluate(`document.querySelector('.error-box')?.hidden`), true, 'Viewer reported a load error');
}

async function checkPng(client, color, name, requireStructure = false) {
  // The residue list can become available before Mol* has drawn the geometry.
  // Poll actual exported pixels rather than treating a transient blank frame as final.
  let png;
  for (let attempt = 0; attempt < (requireStructure ? 12 : 1); attempt++) {
    await settled(client);
    await client.evaluate('delete globalThis.__UI_CHECK_PNG__');
    await click(client, '.image-button');
    await waitFor(client, 'typeof globalThis.__UI_CHECK_PNG__ === "string"', 'actual Mol* PNG export', 30_000);
    png = await client.evaluate(`(async () => {
    const image = new Image();
    image.src = globalThis.__UI_CHECK_PNG__;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const points = [[0, 0], [image.width - 1, 0], [0, image.height - 1], [image.width - 1, image.height - 1]];
    const background = ${color === 'black' ? 0 : 255};
    const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
    let foregroundPixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] > 0 && Math.max(
        Math.abs(pixels[i] - background),
        Math.abs(pixels[i + 1] - background),
        Math.abs(pixels[i + 2] - background),
      ) > 20) {
        foregroundPixels++;
      }
    }
    return { width: image.width, height: image.height, corners: points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]), foregroundPixels, data: image.src };
    })()`);
    if (!requireStructure || png.foregroundPixels > 100) break;
    await delay(250);
  }
  assert.ok(png.width > 0 && png.height > 0, 'PNG has invalid dimensions');
  for (const pixel of png.corners) {
    assert.deepEqual(pixel, [...Array(3).fill(color === 'black' ? 0 : 255), 255], `${name}: PNG background is not ${color}`);
  }
  if (requireStructure) assert.ok(png.foregroundPixels > 100, `${name}: the exported view contains no visible structure`);
  await writeFile(join(OUTPUT, `${name}.png`), Buffer.from(png.data.split(',')[1], 'base64'));
  report.checks.push({ name, width: png.width, height: png.height, corners: png.corners, foregroundPixels: png.foregroundPixels });
  report.screenshots.push(`${name}.png`);
}

async function checkGro(client, target) {
  await click(client, '#open-tab');
  const formats = await client.evaluate(`({
    accept: document.querySelector('input[type=file]').accept,
    label: document.querySelector('.dropzone').textContent,
  })`);
  assert.ok(formats.accept.split(',').includes('.gro'), 'The local file picker must accept .gro');
  assert.match(formats.label, /GRO/i, 'The supported-format label must mention GRO');
  report.checks.push({ name: `${target}-gro-file-picker`, ...formats });

  await openFixture(client, GRO_FIXTURE);
  await waitFor(client, `[...document.querySelectorAll('.residue-code')].map(el => el.textContent).join('') === 'AGVK'`, 'GRO sequence');
  const residues = await client.evaluate(`[...document.querySelectorAll('.residue-cell')].map(el => ({
    code: el.querySelector('.residue-code').textContent,
    number: el.querySelector('.residue-number').textContent,
    title: el.title,
    disabled: el.disabled,
  }))`);
  assert.deepEqual(residues.map(({ number }) => number), ['41', '42', '43', '44'], 'GRO author residue numbers changed');
  assert.ok(residues.every(({ title, disabled }) => title.startsWith('Chain A') && !disabled), 'GRO observed residues must be selectable on the inferred chain');
  report.checks.push({ name: `${target}-gro-sequence`, residues });

  // The same selection must appear in the sequence, the editable Residues
  // input, and the live viewer. Exercise actual DOM mouse modifiers.
  await click(client, '.residue-cell:not(:disabled)');
  await waitFor(client,
    "document.querySelector('.selection-input')?.value === 'A:41' && document.querySelectorAll('.residue-cell.is-selected').length === 1",
    'single sequence pick populates Residues');
  await client.evaluate(`(() => {
    const cell = [...document.querySelectorAll('.residue-cell')].find(
      item => item.querySelector('.residue-number')?.textContent === '42',
    );
    cell.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
  })()`);
  await waitFor(client, "document.querySelector('.selection-input')?.value === 'A:41-42'", 'Ctrl-click selection');
  await client.evaluate(`(() => {
    const cell = [...document.querySelectorAll('.residue-cell')].find(
      item => item.querySelector('.residue-number')?.textContent === '44',
    );
    cell.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
  })()`);
  await waitFor(client,
    "document.querySelector('.selection-input')?.value === 'A:42-44' && document.querySelectorAll('.residue-cell.is-selected').length === 3",
    'Shift-click range updates selected sequence');
  await client.evaluate("document.querySelector('.selection-input').value = 'A:41,43'");
  await click(client, '.selection-editor .primary-small');
  await waitFor(client,
    "document.querySelector('.selection-input')?.value === 'A:41,43' && document.querySelectorAll('.residue-cell.is-selected').length === 2",
    'committed text selection');
  await client.evaluate("document.querySelector('.selection-input').value = 'A:400'");
  await click(client, '.selection-editor .primary-small');
  await waitFor(client,
    "document.querySelector('.field-error')?.textContent.includes('not observed') && document.querySelectorAll('.residue-cell.is-selected').length === 2",
    'invalid text leaves previous selection untouched');
  await screenshot(client, `${target}-gro-residue-selection`);
  report.checks.push({ name: `${target}-selection-synchronization`, keyboard: true, sequence: true, input: true });

  await checkPng(client, 'black', `${target}-gro-render`, true);

  // Round-trip the actual loaded model through the browser's export control.
  // This verifies nm -> Å and first-frame selection in the complete viewer path.
  await client.evaluate('delete globalThis.__UI_CHECK_STRUCTURE__');
  await click(client, '.download-button');
  await waitFor(client, 'globalThis.__UI_CHECK_STRUCTURE__ !== undefined', 'GRO mmCIF export');
  const exported = await client.evaluate('globalThis.__UI_CHECK_STRUCTURE__');
  assert.match(exported.filename, /^minimal-two-frame\.cif$/, 'GRO export must use a normalized mmCIF filename');
  const parsed = await CIF.parseText(exported.text).run();
  assert.equal(parsed.isError, false, 'GRO export must be valid mmCIF');
  const atoms = parsed.result.blocks[0]?.categories.atom_site;
  assert.ok(atoms, 'GRO export has no atomic coordinates');
  assert.equal(atoms.rowCount, 16, 'The viewer must export one frame, not merge both GRO frames');
  const coordinates = ['Cartn_x', 'Cartn_y', 'Cartn_z'].map(field => atoms.getField(field).float(0));
  assert.deepEqual(coordinates, [10, 20, 30], 'GRO coordinates must be in Å and come from the first frame');
  report.checks.push({ name: `${target}-gro-export`, filename: exported.filename, atomCount: atoms.rowCount, firstAtomAngstrom: coordinates });
  await writeFile(join(OUTPUT, `${target}-gro-export.cif`), exported.text);
  await screenshot(client, `${target}-gro-viewer`);
}

async function setBackground(client, color) {
  await click(client, `[data-background="${color}"]`);
  await waitFor(client, `document.querySelector('[data-background="${color}"]')?.getAttribute('aria-pressed') === 'true'
    && JSON.parse(localStorage.getItem('protpeek-ui-check-storage') || '{}')['protpeek:viewer-background'] === '${color}'`, 'saved background preference');
  await settled(client);
}

// Include the widths on both sides of CSS breakpoints and a short side panel.
// These checks run against the actual production Chrome and Firefox builds.
const PANEL_SIZES = [
  { width: 200, height: 320 },
  { width: 240, height: 480 },
  { width: 300, height: 900 },
  { width: 320, height: 500 },
  { width: 400, height: 900 },
  { width: 461, height: 600 },
  { width: 680, height: 600 },
];

async function checkSubtleSelections(client, label) {
  const styles = await client.evaluate(`(() => {
    const selected = document.querySelector('.view-background-choice[aria-pressed="true"]');
    const navigation = document.querySelector('.nav-tab.is-active');
    return {
      selectedBackground: selected?.dataset.background,
      boxShadow: selected && getComputedStyle(selected).boxShadow,
      height: selected?.getBoundingClientRect().height,
      navIndicator: navigation && getComputedStyle(navigation, '::before').content,
    };
  })()`);
  assert.equal(styles.boxShadow, 'none', `${label}: the background choice has a selection underline`);
  assert.ok(styles.height <= 30, `${label}: background controls are too prominent`);
  assert.ok(['none', 'normal'].includes(styles.navIndicator), `${label}: tab selection has an underline`);
  report.checks.push({ name: label, ...styles });
}

async function checkResiduesLabelLayout(client, name) {
  // Element bounds alone miss ink overflow: the old 54px label box was
  // narrower than its actual uppercase text, which overlapped the input.
  const bounds = await client.evaluate(`(() => {
    const label = document.querySelector('.selection-editor label');
    const input = document.querySelector('.selection-editor .selection-input');
    if (!label || !input) return null;
    const range = document.createRange();
    range.selectNodeContents(label);
    const ink = range.getBoundingClientRect();
    const field = input.getBoundingClientRect();
    return {
      text: label.textContent,
      textLeft: ink.left, textRight: ink.right,
      textTop: ink.top, textBottom: ink.bottom,
      inputLeft: field.left, inputRight: field.right,
      inputTop: field.top, inputBottom: field.bottom,
      labelWidth: label.getBoundingClientRect().width,
      inputWidth: field.width,
      properlyAssociated: label.htmlFor === input.id,
    };
  })()`);
  assert.ok(bounds, `${name}: missing Residues label or field`);
  assert.equal(bounds.text, 'Residues', `${name}: wrong label`);
  assert.equal(bounds.properlyAssociated, true, `${name}: label not associated with input`);
  assert.ok(bounds.textRight <= bounds.inputLeft - 2 ||
      bounds.textBottom <= bounds.inputTop + 1 ||
      bounds.textTop >= bounds.inputBottom - 1,
    `${name}: RESIDUES ink overlaps the input: ${JSON.stringify(bounds)}`);
  assert.ok(bounds.inputWidth >= 40,
    `${name}: residue field is too narrow to use: ${JSON.stringify(bounds)}`);
  assert.ok(bounds.textLeft >= -1 && bounds.inputRight <= (await client.evaluate('innerWidth')) + 1,
    `${name}: residue controls overflow horizontally: ${JSON.stringify(bounds)}`);
  report.checks.push({ name, ...bounds });
}

async function checkInspector(client, label, requireScroll) {
  const bounds = await client.evaluate(`(() => {
    const panel = document.querySelector('.inspector');
    const workspace = document.querySelector('.viewer-workspace');
    const frame = document.querySelector('.viewer-frame');
    const summary = document.querySelector('.customization-toggle');
    const result = {
      frameHeight: frame.getBoundingClientRect().height,
      inspectorHeight: panel.clientHeight,
      inspectorScrollHeight: panel.scrollHeight,
      inspectorBottom: panel.getBoundingClientRect().bottom,
      workspaceBottom: workspace.getBoundingClientRect().bottom,
      overflowY: getComputedStyle(panel).overflowY,
      footerLeft: document.querySelector('.app-footer .feedback-link').getBoundingClientRect().left,
      summaryTextLeft: summary.getBoundingClientRect().left + parseFloat(getComputedStyle(summary).paddingLeft),
    };
    panel.scrollTop = panel.scrollHeight;
    return result;
  })()`);
  assert.ok(bounds.frameHeight >= 59, `${label}: the 3D viewer collapsed`);
  assert.ok(bounds.inspectorBottom <= bounds.workspaceBottom + 1, `${label}: inspector extends below the panel`);
  assert.equal(bounds.overflowY, 'auto', `${label}: inspector cannot scroll`);
  assert.ok(Math.abs(bounds.footerLeft - bounds.summaryTextLeft) <= 1,
    `${label}: footer text is not aligned with Customize view`);
  if (requireScroll) {
    assert.ok(bounds.inspectorScrollHeight > bounds.inspectorHeight + 1, `${label}: inspector clips controls instead of scrolling`);
    await settled(client);
    const sequenceVisible = await client.evaluate(`(() => {
      const panel = document.querySelector('.inspector').getBoundingClientRect();
      const summary = document.querySelector('.customization-toggle').getBoundingClientRect();
      const sequence = document.querySelector('.sequence-scroll').getBoundingClientRect();
      return sequence.bottom <= panel.bottom + 2 && sequence.top >= Math.max(panel.top, summary.bottom) - 2;
    })()`);
    assert.equal(sequenceVisible, true, `${label}: sequence controls are not reachable by scrolling`);
  }
  await client.evaluate('document.querySelector(".inspector").scrollTop = 0');
  report.checks.push({ name: label, ...bounds });
}

async function checkNavigationAndFooter(client, label) {
  const bounds = await client.evaluate(`(() => {
    const navigation = document.querySelector('.top-nav');
    const footer = document.querySelector('.app-footer');
    const feedback = footer?.querySelector('.feedback-link');
    const content = [...document.querySelectorAll('.app-page, .viewer-workspace')]
      .find(element => !element.hidden);
    if (!navigation || !footer || !feedback || !content) return null;
    const nav = navigation.getBoundingClientRect();
    const foot = footer.getBoundingClientRect();
    const link = feedback.getBoundingClientRect();
    const page = content.getBoundingClientRect();
    return {
      tabLabels: [...navigation.querySelectorAll('[role=tab]')].map(tab => {
        const copy = tab.cloneNode(true);
        copy.querySelector('.structure-count')?.remove();
        return copy.textContent.trim();
      }),
      navigationTop: nav.top, navigationBottom: nav.bottom,
      contentTop: page.top, footerTop: foot.top, footerBottom: foot.bottom,
      feedbackLeft: link.left, feedbackBottom: link.bottom,
      feedbackVisible: link.width > 0 && link.height > 0,
      viewportHeight: innerHeight,
    };
  })()`);
  assert.ok(bounds, `${label}: missing top navigation, visible content or feedback footer`);
  assert.deepEqual(bounds.tabLabels, ['Article', 'Open', 'Structure'], `${label}: incorrect navigation tabs`);
  assert.ok(bounds.navigationTop >= -1 && bounds.navigationTop <= 120,
    `${label}: navigation must stay at the top of the extension`);
  assert.ok(bounds.navigationBottom <= bounds.contentTop + 1,
    `${label}: navigation must precede the content`);
  assert.equal(bounds.feedbackVisible, true, `${label}: feedback must remain visible`);
  assert.ok(bounds.feedbackLeft >= -1 && bounds.feedbackLeft <= 25,
    `${label}: feedback must stay at the left edge of the footer`);
  assert.ok(bounds.footerTop >= bounds.viewportHeight - 70 && bounds.footerBottom <= bounds.viewportHeight + 1,
    `${label}: feedback footer must remain at the bottom`);
  assert.ok(bounds.feedbackBottom <= bounds.viewportHeight + 1,
    `${label}: feedback is clipped below the viewport`);
  report.checks.push({ name: `${label}-top-navigation-and-feedback-footer`, ...bounds });
}

async function checkStructureCount(client, target) {
  const badge = `document.querySelector('#page-tab .structure-count')`;
  const empty = `document.querySelector('.page-scan-status')?.textContent?.startsWith('No ')`;
  const state = 'globalThis.__UI_ARTICLE__';
  await waitFor(client, empty, 'initial empty article scan');
  assert.equal(await client.evaluate(`Boolean(${badge}?.hidden)`), true,
    'The article structure count must be hidden when no structures were found');
  const structures = [
    { id: '1crn', displayId: '1CRN', type: 'pdb', format: 'legacy', sources: ['text'] },
    { id: 'P69905', displayId: 'P69905', type: 'uniprot', sources: ['text'] },
  ];
  await client.evaluate(`(() => {
    ${state}.results = ${JSON.stringify({ 21: structures, 22: structures.slice(0, 1) })};
    globalThis.browser.tabs.onUpdated.emit(21, { status: 'complete' }, { windowId: 1, active: true });
  })()`);
  await waitFor(client, `Number(${badge}?.textContent) === 2`, 'mixed identifier count');
  assert.equal(await client.evaluate("document.querySelector('.results-heading')?.textContent"), '2 IDENTIFIERS DETECTED',
    'A text match does not establish that a structure is available');
  assert.equal(await client.evaluate(`${badge}?.hidden`), false,
    'The nonzero article structure count must be visible');

  // Hold a manual rescan of A, switch A → B → A before B is scanned, then
  // release the outdated manual response. No storage notification is fired.
  await client.evaluate(`(() => { ${state}.holdNext = true; ${state}.results[21] = []; })()`);
  await click(client, '.page-view .scan-button');
  await waitFor(client, `typeof ${state}.release === 'function'`, 'held manual scan');
  assert.equal(await client.evaluate(`(() => {
    ${state}.results[21] = ${JSON.stringify(structures)};
    ${state}.activeId = 22;
    globalThis.browser.tabs.onActivated.emit({ tabId: 22, windowId: 1 });
    const cleared = ${badge}.hidden;
    ${state}.activeId = 21;
    globalThis.browser.tabs.onActivated.emit({ tabId: 21, windowId: 1 });
    return cleared && ${badge}.hidden;
  })()`), true, 'Changing the active article must reset the previous count');
  await waitFor(client, `Number(${badge}?.textContent) === 2 && !${badge}.hidden`, 'same article after quick return');
  await client.evaluate(`${state}.release()`);
  await settled(client);
  assert.equal(await client.evaluate(`Number(${badge}?.textContent)`), 2,
    'A late response from the previous visit must not clear the current result');
  await client.evaluate(`(() => {
    ${state}.activeId = 22;
    globalThis.browser.tabs.onActivated.emit({ tabId: 22, windowId: 1 });
  })()`);
  await waitFor(client, `Number(${badge}?.textContent) === 1`, 'new article count');
  await client.evaluate(`${state}.results[22] = []`);
  for (let index = 0; index < 2; index++) {
    await click(client, '.page-view .scan-button');
    await waitFor(client, `${empty} && !document.querySelector('.page-view .scan-button').disabled`, 'empty manual rescan');
    assert.equal(await client.evaluate(`${badge}?.hidden`), true, 'An empty rescan must hide the badge');
  }
  const scanned = await client.evaluate(`${state}.scanned`);
  assert.deepEqual(scanned, [21, 21, 21, 21, 22, 22, 22]);
  report.checks.push({ name: `${target}-article-structure-count`, mixedIdentifiers: true, activeTabReset: true,
    staleScansIgnored: true, identicalRescan: true, scanned });
}

async function checkPdf(client, target) {
  const update = url => client.evaluate(`(() => {
    globalThis.__UI_ARTICLE__.url = ${JSON.stringify(url)};
    globalThis.browser.tabs.onUpdated.emit(22, { status: 'complete', url: globalThis.__UI_ARTICLE__.url },
      { windowId: 1, active: true, status: 'complete' });
  })()`);
  const ids = `[...document.querySelectorAll('.scan-result .result-id')].map(e => e.textContent)`;
  const expected = ['7YWY', 'P04637-2', '1AON', '1GRL', 'AF-P04637-2-F1-model_v6', '1CRN'];
  const origin = await client.evaluate('location.origin');
  await update(origin + '/article.pdf#page=2');
  await waitFor(client, `${ids}.length === 6`, 'automatic PDF text and link detection');
  assert.deepEqual((await client.evaluate(ids)).sort(), expected.slice().sort());
  await update(origin + '/blocked.pdf');
  await waitFor(client, `document.querySelector('.page-scan-status').textContent.includes('Open PDF')`, 'PDF fallback');
  assert.deepEqual(await client.evaluate(ids), []);
  await client.evaluate(`(() => {
    const dt = new DataTransfer();
    const data = Uint8Array.from(atob('${Buffer.from(articleFixture()).toString('base64')}'), ch => ch.charCodeAt(0));
    dt.items.add(new File([data], 'test.pdf', { type: 'application/pdf' }));
    document.querySelector('#page-panel').dispatchEvent(new DragEvent('drop', {
      bubbles: true, cancelable: true, dataTransfer: dt
    }));
  })()`);
  await waitFor(client, `${ids}.length === 6`, 'local PDF drop');
  assert.deepEqual((await client.evaluate(ids)).sort(), expected.slice().sort());
  await update(origin + '/article.html');
  await waitFor(client, `document.querySelector('.page-scan-status').textContent.startsWith('No ')`, 'return to HTML');
  report.checks.push({ name: `${target}-pdf`, online: true, blocked: true, drop: true, ids: expected });
}

async function checkViewerControls(client, target) {
  assert.equal(await client.evaluate(`document.querySelector('#structure-tab')?.getAttribute('aria-selected')`), 'true',
    'Loading a structure must select the Structure tab');
  assert.equal(await client.evaluate(`document.querySelector('.auto-rotate-button')?.getAttribute('aria-pressed')`), 'false',
    'Auto rotate must initially be off');
  await click(client, '.auto-rotate-button');
  await waitFor(client, `document.querySelector('.auto-rotate-button')?.getAttribute('aria-pressed') === 'true'`, 'enabled auto rotation');
  await click(client, '.auto-rotate-button');
  await waitFor(client, `document.querySelector('.auto-rotate-button')?.getAttribute('aria-pressed') === 'false'`, 'stopped auto rotation');
  await click(client, '.expand-button');
  await waitFor(client, `document.querySelector('.viewer-frame')?.classList.contains('is-expanded')
    && document.querySelector('.expand-button')?.getAttribute('aria-pressed') === 'true'`, 'expanded molecular viewer');
  const expanded = await client.evaluate(`(() => {
    const rect = document.querySelector('.viewer-frame').getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, viewportWidth: innerWidth, viewportHeight: innerHeight };
  })()`);
  assert.ok(expanded.left >= -1 && expanded.left <= 1 && expanded.top >= -1 && expanded.top <= 1,
    'Expanded viewer must start at the viewport origin');
  assert.ok(Math.abs(expanded.width - expanded.viewportWidth) <= 2 && Math.abs(expanded.height - expanded.viewportHeight) <= 2,
    'Expanded viewer must fill the extension viewport');
  await client.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await client.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await waitFor(client, `!document.querySelector('.viewer-frame')?.classList.contains('is-expanded')
    && document.querySelector('.expand-button')?.getAttribute('aria-pressed') === 'false'`, 'Escape restores the standard viewer');
  await checkNavigationAndFooter(client, `${target}-viewer-after-expand`);
  report.checks.push({ name: `${target}-viewer-rotation-and-expansion`, expanded, escapeRestoresLayout: true });
}

async function checkExtension(client, origin, target) {
  await client.call('Emulation.setDeviceMetricsOverride', { width: 400, height: 900, deviceScaleFactor: 1, mobile: false });
  await client.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await client.call('Page.navigate', { url: `${origin}/sidepanel.html` });
  await waitFor(client, `location.href === ${JSON.stringify(`${origin}/sidepanel.html`)}
    && document.readyState === 'complete' && document.querySelector('#page-tab') !== null`, `${target} Page screen`);
  await client.evaluate('localStorage.removeItem("protpeek-ui-check-storage")');
  await reload(client);
  await waitFor(client, 'document.querySelector("#page-tab")?.getAttribute("aria-selected") === "true"', 'default Page tab');

  const feedbackLink = await client.evaluate(`(() => {
    const link = document.querySelector('.app-footer .feedback-link');
    return link && {
      text: link.textContent,
      childElements: link.childElementCount,
      href: link.getAttribute('href'),
      target: link.target,
      rel: link.rel,
      visible: link.getClientRects().length > 0,
      footerLinks: document.querySelectorAll('.app-footer a').length,
    };
  })()`);
  assert.ok(feedbackLink, 'The extension should have a feedback link in its footer');
  const expectedBetaUrl = 'https://groups.google.com/g/protpeek-android-app';
  assert.deepEqual(feedbackLink, {
    text: 'Join Android Beta',
    childElements: 0,
    href: expectedBetaUrl,
    target: '_blank',
    rel: 'noopener noreferrer',
    visible: true,
    footerLinks: 1,
  }, 'The footer should show one plain-text Join Android Beta link to the Google Group');
  report.checks.push({ name: `${target}-feedback-link-configuration` });
  await checkNavigationAndFooter(client, `${target}-initial`);
  await checkStructureCount(client, target);
  await checkPdf(client, target);

  for (const theme of ['light', 'dark']) {
    await client.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    for (const { width, height } of PANEL_SIZES) {
      await client.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      for (const section of ['page', 'open']) {
        await click(client, `#${section}-tab`);
        const name = `${target}-${section}-${theme}-${width}x${height}`;
        await layout(client, name, '.nav-tab, .scan-button, .page-title, .page-subtitle, .feedback-link, .scan-result, .identifier-input, .load-button, .dropzone');
        await checkNavigationAndFooter(client, name);
        if ([200, 400, 680].includes(width)) await screenshot(client, name);
      }
    }
  }

  await client.call('Emulation.setDeviceMetricsOverride', { width: 400, height: 900, deviceScaleFactor: 1, mobile: false });
  await client.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await openFixture(client);
  await checkViewerControls(client, target);
  await click(client, '.customization-toggle');
  await waitFor(client, 'document.querySelector("[data-background=white]")?.getAttribute("aria-pressed") === "true"', 'default white background');
  await checkSubtleSelections(client, `${target}-background-white-style`);
  await checkPng(client, 'white', `${target}-export-white`);
  await setBackground(client, 'black');
  await checkSubtleSelections(client, `${target}-background-black-style`);
  await checkPng(client, 'black', `${target}-export-black`);

  // Changing the system theme must not replace the independent canvas choice.
  for (const theme of ['dark', 'light']) {
    await client.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await settled(client);
    await checkPng(client, 'black', `${target}-export-black-ui-${theme}`);
    for (const { width, height } of PANEL_SIZES) {
      await client.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await settled(client);
      const name = `${target}-viewer-${theme}-${width}x${height}`;
      await layout(client, name, '.nav-tab, .viewer-actions button, .structure-modes select, .selection-actions button, .view-background-choice, .selection-editor input, .selection-controls select, .selection-palette button');
      await checkNavigationAndFooter(client, name);
      await checkResiduesLabelLayout(client, `${name}-residues-label`);
      await checkInspector(client, name, width === 200 && height === 320);
      if ([200, 400, 680].includes(width)) await screenshot(client, name);
    }
  }
  // All three top tabs and the feedback footer remain usable after loading.
  await client.call('Emulation.setDeviceMetricsOverride', { width: 200, height: 320, deviceScaleFactor: 1, mobile: false });
  for (const section of ['page', 'open']) {
    await click(client, `#${section}-tab`);
    assert.ok(await client.evaluate("document.querySelector('.app-footer .feedback-link')?.getClientRects().length ?? 0") > 0,
      'Feedback must stay visible while a structure is open');
    await layout(client, `${target}-loaded-${section}-narrow`, '.nav-tab, .feedback-link, .identifier-input, .load-button, .dropzone');
    await checkNavigationAndFooter(client, `${target}-loaded-${section}-narrow`);
  }
  await click(client, '#structure-tab');
  assert.equal(await client.evaluate(`document.querySelector('#structure-tab')?.getAttribute('aria-selected')`), 'true');
  await layout(client, `${target}-viewer-restored-narrow`, '.nav-tab, .viewer-actions button, .view-background-choice, .selection-editor input');
  await client.call('Emulation.setDeviceMetricsOverride', { width: 400, height: 900, deviceScaleFactor: 1, mobile: false });
  await click(client, '.viewer-actions .viewer-button[title="Reset view"]');
  await checkPng(client, 'black', `${target}-export-after-reset`);
  // A failed replacement must never leave the old structure silently exportable.
  await client.evaluate(`(() => {
    const files = new DataTransfer();
    files.items.add(new File(['unsupported'], 'replacement.txt'));
    document.querySelector('.viewer-frame').dispatchEvent(new DragEvent('drop', { dataTransfer: files }));
  })()`);
  await waitFor(client, "!document.querySelector('.error-box').hidden", 'replacement error');
  const failure = await client.evaluate(`({
    message: document.querySelector('.error-box span').textContent,
    status: document.querySelector('.load-status').textContent,
    blocked: ['.image-button', '.download-button'].every(selector => document.querySelector(selector).disabled),
  })`);
  assert.ok(failure.message.includes('replacement.txt') && failure.message.includes('Still showing minimal.pdb'));
  assert.equal(failure.status, '');
  assert.equal(failure.blocked, true);
  await click(client, '.keep-button');
  assert.equal(await client.evaluate("document.querySelector('.download-button').disabled"), false);
  report.checks.push({ name: `${target}-failed-replacement`, ...failure });
  // Loading another local structure must retain the selected background.
  await openFixture(client, join(ROOT, 'tests/fixtures/minimal.cif'));
  await checkPng(client, 'black', `${target}-export-after-reload-structure`);
  // Browser-local preference survives a fresh document as well.
  await reload(client);
  await openFixture(client);
  await checkPng(client, 'black', `${target}-export-after-panel-reopen`);
  await checkGro(client, target);
  await checkReviewPrompt(client, target);
}

async function checkReviewPrompt(client, target) {
  const seed = `(() => {
    const now = Date.now();
    localStorage.setItem('protpeek-ui-check-storage', JSON.stringify({
      'protpeek:review-prompt': {
        firstUsedAt: now - 8 * 86400000,
        lastUsedDay: new Date(now - 86400000).toISOString().slice(0, 10),
        activeDays: 4, promptCount: 0, nextPromptAt: 0, dismissed: false,
      },
    }));
  })()`;
  await client.evaluate(seed);
  await reload(client);
  assert.equal(await client.evaluate('document.querySelector(".review-prompt").hidden'), true, 'No review prompt just for opening a panel');
  await openFixture(client);
  await waitFor(client, 'document.querySelector(".review-prompt")?.hidden === false', 'review invitation after successful use');
  for (const theme of ['light', 'dark']) {
    await client.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    for (const { width, height } of [{ width: 200, height: 320 }, { width: 400, height: 900 }]) {
      await client.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      const name = `${target}-review-${theme}-${width}x${height}`;
      await layout(client, name, '.review-prompt, .review-prompt button, .nav-tab');
      const bounds = await client.evaluate(`(() => {
        const prompt = document.querySelector('.review-prompt').getBoundingClientRect();
        const navigation = document.querySelector('.top-nav').getBoundingClientRect();
        const footer = document.querySelector('.app-footer').getBoundingClientRect();
        return {
          clipped: [...document.querySelectorAll('.review-prompt button')].filter(button => {
            const rect = button.getBoundingClientRect();
            return rect.top < prompt.top || rect.bottom > prompt.bottom;
          }).map(button => button.textContent),
          navigationTop: navigation.top, navigationBottom: navigation.bottom,
          promptTop: prompt.top, promptBottom: prompt.bottom,
          footerTop: footer.top, footerBottom: footer.bottom, height: innerHeight,
        };
      })()`);
      assert.deepEqual(bounds.clipped, [], `${name}: review actions must be visible without scrolling`);
      assert.ok(bounds.navigationTop >= -1 && bounds.navigationBottom <= bounds.promptTop + 1,
        `${name}: top navigation must remain visible above the review prompt`);
      assert.ok(bounds.promptBottom <= bounds.footerTop + 1 && bounds.footerBottom <= bounds.height + 1,
        `${name}: the review prompt must not overlap the feedback footer`);
      await checkNavigationAndFooter(client, name);
      await screenshot(client, name);
    }
  }
  await click(client, '.review-prompt-actions button:nth-child(2)');
  assert.equal(await client.evaluate('document.querySelector(".review-prompt").hidden'), true);
  await reload(client);
  await openFixture(client);
  assert.equal(await client.evaluate('document.querySelector(".review-prompt").hidden'), true, 'Later persists across panel reopen');
  await client.evaluate(seed);
  await reload(client);
  await openFixture(client);
  await waitFor(client, 'document.querySelector(".review-prompt")?.hidden === false', 'eligible review invitation');
  assert.equal(await client.evaluate('globalThis.__UI_CHECK_REVIEW_URL__'), undefined, 'Store must not open automatically');
  await click(client, '.review-prompt-primary');
  await waitFor(client, 'document.querySelector(".review-prompt")?.hidden === true', 'review link completion');
  const expected = target.startsWith('firefox')
    ? FIREFOX_REVIEWS_URL
    : CHROME_REVIEWS_URL;
  assert.equal(await client.evaluate('globalThis.__UI_CHECK_REVIEW_URL__'), expected, 'Correct store review URL');
  await waitFor(client, `JSON.parse(localStorage.getItem('protpeek-ui-check-storage'))['protpeek:review-prompt'].dismissed === true`, 'persistent review dismissal');
  await client.evaluate(seed);
  await reload(client);
  await openFixture(client);
  await waitFor(client, 'document.querySelector(".review-prompt")?.hidden === false', 'eligible opt-out invitation');
  await click(client, '.review-prompt-actions button:nth-child(3)');
  await waitFor(client, `JSON.parse(localStorage.getItem('protpeek-ui-check-storage'))['protpeek:review-prompt'].dismissed === true`, 'persistent opt-out');
  await reload(client);
  await openFixture(client);
  assert.equal(await client.evaluate('document.querySelector(".review-prompt").hidden'), true, 'Opt-out persists across panel reopen');
  report.checks.push({ name: `${target}-review-scheduling-actions-and-store` });
}

async function checkDocs(client, origin) {
  for (const path of ['/', '/privacy/']) {
    await client.call('Page.navigate', { url: `${origin}${path}` });
    await waitFor(client, `location.href === ${JSON.stringify(`${origin}${path}`)}
      && document.querySelector('h1') !== null && document.readyState === 'complete'`, path);
    for (const theme of ['light', 'dark']) {
      await client.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      for (const width of [300, 400]) {
        await client.call('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
        const name = `docs-${path.includes('privacy') ? 'privacy' : 'home'}-${theme}-${width}`;
        await layout(client, name, 'header a');
        await screenshot(client, name);
      }
    }
  }
}

async function serve(root) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname === '/article.pdf') {
        response.writeHead(200, { 'Content-Type': 'application/pdf' });
        response.end(articleFixture());
        return;
      }
      let path = resolve(root, `.${decodeURIComponent(url.pathname)}`);
      if (!path.startsWith(`${root}${sep}`) && path !== root) throw new Error('Invalid asset path');
      if ((await stat(path)).isDirectory()) path = join(path, 'index.html');
      response.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
      response.end(await readFile(path));
    } catch {
      response.writeHead(404);
      response.end('Not found');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

async function chromePath() {
  for (const candidate of [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean)) {
    try { await access(candidate); return candidate; } catch { /* Try the next installed browser. */ }
  }
  throw new Error('Chrome is not installed. Set CHROME_PATH or run this check on the Ubuntu CI runner.');
}

await mkdir(OUTPUT, { recursive: true });
let chrome;
let profile;
const servers = [];
let client;
let stderr = '';
try {
  const executable = await chromePath();
  await Promise.all(['chrome-mv3', 'firefox-mv3'].map(target => access(join(ROOT, '.output', target, 'sidepanel.html'))));
  const origins = {};
  for (const [name, root] of [['chrome-mv3', '.output/chrome-mv3'], ['firefox-mv3', '.output/firefox-mv3'], ['docs', 'docs']]) {
    const { server, origin } = await serve(join(ROOT, root));
    servers.push(server);
    origins[name] = origin;
  }
  profile = await mkdtemp(join(tmpdir(), 'protpeek-ui-check-'));
  chrome = spawn(executable, [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--no-first-run',
    '--no-default-browser-check', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  chrome.stderr.on('data', data => { stderr += data.toString(); });
  let port;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break; } catch { await delay(100); }
  }
  assert.ok(port, `Chrome did not start: ${stderr.slice(-2000)}`);
  const targets = await (await globalThis.fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find(target => target.type === 'page');
  assert.ok(page?.webSocketDebuggerUrl, 'Chrome has no debuggable page');
  client = await Cdp.connect(page.webSocketDebuggerUrl);
  await client.call('Page.enable');
  await client.call('Runtime.enable');
  client.on('Runtime.exceptionThrown', ({ exceptionDetails }) => report.exceptions.push(exceptionDetails.exception?.description ?? exceptionDetails.text));
  await client.call('Page.addScriptToEvaluateOnNewDocument', { source: extensionStub });
  for (const target of ['chrome-mv3', 'firefox-mv3']) await checkExtension(client, origins[target], target);
  await checkDocs(client, origins.docs);
  assert.deepEqual(report.exceptions, [], 'Uncaught browser JavaScript exceptions');
  report.passed = true;
  process.stdout.write(`Browser UI check passed: ${report.checks.length} assertions, ${report.screenshots.length} images.\n`);
} catch (error) {
  report.passed = false;
  report.error = error.stack ?? String(error);
  if (client) {
    try { await screenshot(client, 'failure'); } catch { /* Keep the original failure. */ }
  }
  process.stderr.write(`${report.error}\n`);
  process.exitCode = 1;
} finally {
  await writeFile(join(OUTPUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  client?.close();
  chrome?.kill();
  await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
  if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
