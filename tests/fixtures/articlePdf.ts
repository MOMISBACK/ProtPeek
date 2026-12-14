// SPDX-License-Identifier: MPL-2.0
// Small, deterministic PDF with two text pages and two clickable annotations.
// All bytes are ASCII, so JS string lengths equal stream lengths/offsets.
export function articleFixture(): Uint8Array<ArrayBuffer> {
  const page = (contents: number, annotations = '') =>
    `<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R >> >> ` +
    `/MediaBox [0 0 612 792] /Contents ${contents} 0 R ${annotations} >>`;
  const stream = (text: string) => {
    const data = `BT /F1 12 Tf 72 700 Td 18 TL (${text}) Tj ET`;
    return `<< /Length ${data.length} >>\nstream\n${data}\nendstream`;
  };
  const annotation = (id: string) =>
    '<< /Type /Annot /Subtype /Link /Rect [20 20 120 40] ' +
    `/A << /S /URI /URI (https://www.rcsb.org/structure/${id}) >> >>`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [4 0 R 6 0 R] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    page(5, '/Annots [8 0 R 9 0 R]'),
    stream('PDB 7Y) Tj T* (WY. UniProt P04637-) Tj T* (2. PDB entries'),
    page(7),
    stream('1AON and 1GRL. AF-P04637-2-F1-model_v6.'),
    annotation('pdb_00007ywy'),
    annotation('1CRN'),
  ];
  let pdf = '%PDF-1.4\n';
  let table = '0000000000 65535 f \n';
  for (const [index, object] of objects.entries()) {
    table += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const offset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n${table}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n`;
  return new TextEncoder().encode(`${pdf}startxref\n${offset}\n%%EOF\n`);
}
