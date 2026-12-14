// SPDX-License-Identifier: MPL-2.0
import { parseStructureIdentifier } from '../structures/identifiers';

const DASH = /[‐‑–−]/g;
const LABEL_OR_MAP = /^(?:PDB|EMDB|UniProt(?:KB)?|accessions?|numbers?|identifiers?|EMDB?-\d{4,})$/i;

/**
 * Rejoin line-wrapped identifiers, not arbitrary adjacent words or columns.
 * Keep hyphens that encode an isoform, model or map. Discard a typesetter's
 * end-of-line hyphen only when the joined token itself has a known shape.
 */
export function normalizePdfText(text: string): string {
  const source = text
    .replace(/\r\n?|[\f\u2028\u2029]/g, '\n')
    .replace(/\u00ad(?=[ \t]*\n)/g, '-')
    .replace(/[\u00ad\u200b]/g, '')
    .replace(/\b(EMDB?|AF)[-‐‑–−][ \t]*\n[ \t]*(?=[a-z0-9])/gi, '$1-');
  return source.replace(/([-‐‑–−]?)[ \t]{0,16}\n[ \t]{0,16}/g,
    (wrap: string, dash: string, offset: number) => {
      const before = source.slice(Math.max(0, offset - 96), offset);
      const after = source.slice(offset + wrap.length, offset + wrap.length + 64);
      const right = /^[a-z0-9_‐‑–−-]+/i.exec(after)?.[0];
      if (!right) return wrap;
      if (/(?:https?:\/\/[^\s]+|10\.2210)\/$/i.test(before) &&
          (parseStructureIdentifier(right) || /^pdb[0-9][a-z0-9]{3}$/i.test(right))) {
        return dash;
      }

      const left = /[a-z0-9_‐‑–−-]+$/i.exec(before)?.[0];
      if (!left) return wrap;
      // Do not turn a page number followed by e.g. "and" into a PDB ID.
      if (/^\d+$/.test(left) && /^[a-z]+$/.test(right)) return wrap;
      const prefix = left.replace(DASH, '-');
      const suffix = right.replace(DASH, '-');
      const join = dash ? '-' : '';
      const token = prefix + join + suffix;
      if (LABEL_OR_MAP.test(token) || parseStructureIdentifier(token)) return join;
      if (dash && (LABEL_OR_MAP.test(prefix + suffix) || parseStructureIdentifier(prefix + suffix))) {
        return '';
      }
      return wrap;
    });
}
