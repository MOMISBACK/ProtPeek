// SPDX-License-Identifier: MPL-2.0
import { ArticleStructureScanner, type ArticleLinkSnapshot } from '../article';
import { normalizePdfText } from '../pdf/text';
import type { ZoteroArticleHost, ZoteroItem, ZoteroScanResult } from './types';

export function isSupportedAttachment(item: ZoteroItem): boolean {
  return item.isAttachment() && (
    item.attachmentContentType === 'application/pdf'
    || item.attachmentContentType === 'text/html'
    || item.attachmentContentType === 'application/xhtml+xml'
  );
}

export async function resolveArticleAttachment(
  host: ZoteroArticleHost,
  itemId: number,
): Promise<ZoteroItem> {
  const item = await host.Items.getAsync(itemId);
  if (!item) throw new Error('This item is no longer available in Zotero.');
  if (isSupportedAttachment(item)) return item;
  if (item.isRegularItem()) {
    const best = await item.getBestAttachment();
    let unavailable: ZoteroItem | undefined;
    if (best && isSupportedAttachment(best)) {
      if (await best.getFilePathAsync()) return best;
      unavailable = best;
    }
    for (const attachmentId of item.getAttachments()) {
      if (best && attachmentId === best.id) continue;
      const attachment = await host.Items.getAsync(attachmentId);
      if (attachment && isSupportedAttachment(attachment)) {
        if (await attachment.getFilePathAsync()) return attachment;
        unavailable ??= attachment;
      }
    }
    // Keep the preferred missing attachment so scanning retains its existing
    // actionable download message when no supported local file is available.
    if (unavailable !== undefined) return unavailable;
  }
  throw new Error('Select a paper with a PDF or an HTML attachment in Zotero.');
}

export async function scanZoteroArticle(
  host: ZoteroArticleHost,
  attachment: ZoteroItem,
  readHtmlLinks?: (path: string) => Promise<ArticleLinkSnapshot[]>,
): Promise<ZoteroScanResult> {
  const title = attachment.getField('title') || 'Zotero attachment';
  const result = { tabId: attachment.id, title, structures: [] };
  try {
    const path = await attachment.getFilePathAsync();
    if (!path) {
      throw new Error('This attachment is not available locally. Download it in Zotero first.');
    }
    // Keep Zotero's own all-page extraction. Repair wrapped identifiers in the
    // returned text only, leaving the attachment and Zotero index untouched.
    const isPdf = attachment.attachmentContentType === 'application/pdf';
    const text = isPdf
      ? normalizePdfText((await host.PDFWorker.getFullText(attachment.id, null, true)).text)
      : await attachment.attachmentText;
    let links: ArticleLinkSnapshot[] = [];
    if (!isPdf && readHtmlLinks && isSupportedAttachment(attachment)) {
      try { links = await readHtmlLinks(path); }
      catch { /* Older hosts and unreadable snapshots still have Zotero's extracted text. */ }
    }
    if (!text.trim() && links.length === 0) {
      throw new Error('No extractable text in this document. Use Open to enter an identifier; OCR is not included.');
    }
    const parent = attachment.parentID
      ? await host.Items.getAsync(attachment.parentID)
      : false;
    const metadata = parent
      ? ['title', 'abstractNote', 'extra'].map((field) => ({
          name: field,
          content: parent.getField(field),
        }))
      : [];
    const url = parent ? parent.getField('url') : attachment.getField('url');
    return {
      ...result,
      structures: new ArticleStructureScanner().scan({
        text,
        metadata,
        links,
        ...(url ? { url } : {}),
      }),
    };
  } catch (error: unknown) {
    return {
      ...result,
      error: error instanceof Error ? error.message : 'This document could not be scanned.',
    };
  }
}
