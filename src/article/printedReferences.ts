// SPDX-License-Identifier: MPL-2.0

/** A PDF or plain-text snapshot can contain URLs without any HTML anchors.
 * Keep URLs separate so an untrusted path cannot double as an inline citation.
 */
export function* printedReferences(text: string) {
  let start = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const index = match.index;
    if (start < index) yield { index: start, value: text.slice(start, index), url: false };
    const href = match[0].replace(/[.,;:)\]}]+$/, '');
    yield { index, value: href, url: true };
    start = index + match[0].length;
  }
  if (start < text.length) yield { index: start, value: text.slice(start), url: false };
}
