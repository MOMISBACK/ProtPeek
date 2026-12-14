// SPDX-License-Identifier: MPL-2.0
import { parseHTML } from 'linkedom';
import { describe, expect, it, vi } from 'vitest';
import { snapshotHtmlLinks } from '../../src/zotero/htmlLinks';

function htmlOwner() {
  const { document } = parseHTML('<html><body></body></html>');
  const createHTMLDocument = vi.fn(() => parseHTML('<html><body></body></html>').document);
  Object.defineProperty(document, 'implementation', { value: { createHTMLDocument } });
  return { document, createHTMLDocument };
}

describe('Zotero HTML snapshots', () => {
  it('collects anchor destinations in a detached template without adopting untrusted content', async () => {
    const { document, createHTMLDocument } = htmlOwner();
    const read = vi.fn(async () => new TextEncoder().encode(`
      <a href="https://www.rcsb.org/structure/7YWY">data here</a>
      <a href="https://www.uniprot.org/uniprotkb/P69905/entry">entry</a>
      <a href="javascript:alert(1)">no</a><a href="file:///not-an-identifier">no</a>
      <script>const text = '<a href="https://www.rcsb.org/structure/1AON">';</script>
      <img src="https://www.rcsb.org/structure/2XYZ">
      <!-- <a href="https://www.rcsb.org/structure/1CRN"> -->`));
    const links = await snapshotHtmlLinks(document, read);
    expect(read).toHaveBeenCalledWith(4 * 1024 * 1024);
    expect(createHTMLDocument).toHaveBeenCalledOnce();
    expect(document.body.children).toHaveLength(0);
    expect(links).toEqual([
      { href: 'https://www.rcsb.org/structure/7YWY' },
      { href: 'https://www.uniprot.org/uniprotkb/P69905/entry' },
    ]);
  });

  it('avoids creating a large DOM from many tiny tags', async () => {
    const { document, createHTMLDocument } = htmlOwner();
    const bytes = new TextEncoder().encode('<p>'.repeat(60_001));
    expect(await snapshotHtmlLinks(document, async () => bytes)).toEqual([]);
    expect(createHTMLDocument).not.toHaveBeenCalled();
  });
});
