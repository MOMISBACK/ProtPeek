// SPDX-License-Identifier: MPL-2.0
import type { ArticleLinkSnapshot } from '../article';

const MAX_SNAPSHOT_BYTES = 4 * 1024 * 1024;
const MAX_TAGS = 60_000;
const MAX_LINKS = 5_000;
const MAX_URL_LENGTH = 1_000;

/** Supplement Zotero's extracted text with the destinations of saved HTML links. */
export async function snapshotHtmlLinks(
  owner: Document,
  read: (maxBytes: number) => Promise<Uint8Array>,
): Promise<ArticleLinkSnapshot[]> {
  const bytes = await read(MAX_SNAPSHOT_BYTES);
  const source = new TextDecoder().decode(bytes.subarray(0, MAX_SNAPSHOT_BYTES));
  // A small snapshot made entirely of short tags can still allocate a huge DOM.
  let count = 0;
  for (let i = source.indexOf('<'); i !== -1; i = source.indexOf('<', i + 1)) {
    if (++count > MAX_TAGS) return [];
  }
  // The host may be a privileged XUL document. Parse in an inert HTML template
  // in a separate document. Never attach, adopt, or load any of its contents.
  const template = owner.implementation.createHTMLDocument('').createElement('template');
  template.innerHTML = source;
  const links: ArticleLinkSnapshot[] = [];
  for (const anchor of template.content.querySelectorAll('a[href]')) {
    const href = anchor.getAttribute('href')?.trim();
    if (!href || href.length > MAX_URL_LENGTH || !/^https?:\/\//i.test(href)) continue;
    links.push({ href });
    if (links.length === MAX_LINKS) break;
  }
  return links;
}
