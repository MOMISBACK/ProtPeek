# ProtPeek

**View protein structures without leaving the paper you're reading.**

ProtPeek is a free, open-source protein-structure viewer for Firefox, Chromium, Zotero desktop and Android. The browser and Zotero versions detect structural identifiers in scientific articles. The Android prototype searches protein, gene and publication metadata and opens structures in a mobile viewer.

It is intended for quick inspection while reading, not as a replacement for PyMOL, ChimeraX, Coot, or other full molecular-modelling tools.

[Browser release 0.1.17](https://github.com/MOMISBACK/ProtPeek/releases/tag/browser-v0.1.17) · [Chrome Web Store](https://chromewebstore.google.com/detail/protpeek/mjiidagjpbabdncmgpabcijgndnbemck) · [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/protpeek/) · [Zotero download](https://github.com/MOMISBACK/ProtPeek/releases/download/zotero-v0.1.11/protpeek-zotero-0.1.11.xpi) · [Android APK](https://github.com/MOMISBACK/ProtPeek/releases/download/android-v0.1.0/ProtPeek-Android-0.1.0.apk) · [Signed AAB](https://github.com/MOMISBACK/ProtPeek/releases/download/android-v0.1.0/ProtPeek-Android-0.1.0.aab) · [Privacy](./PRIVACY.md)

The links above point to published downloads. This checkout builds browser version 0.1.19 and Zotero version 0.1.12.

The Zotero plugin is an installable prototype, with the shared blue interface and GroEL icon, top navigation, native rotation/expanded view, and native PNG/mmCIF Save As exports. It scans local PDF and HTML attachments and reuses the same Mol* viewer. See [installation and usage](./zotero/README.md), [release notes](./zotero/RELEASE_NOTES.md), and [validation limits](./zotero/VALIDATION.md).

The Android prototype (0.1.0) has a central search for genes, proteins, UniProt/PDB/AlphaFold identifiers, article titles, DOI and PMID. It separates experimental structures from predicted models and checks exact protein/publication associations. Local structure files, touch controls, customization and native PNG/mmCIF save/share are supported. Recent items contain remote identifiers and metadata, not an offline copy of every structure. See the [Android build, signing and limitations](./android/README.md).

![ProtPeek showing PDB 1AON](./store-assets/protpeek-640x400.png)

## Features

- Detects PDB, UniProt, and AlphaFold identifiers in web articles, browser PDFs and Zotero attachments.
- Loads structures from RCSB PDB and AlphaFold DB. Explicit UniProt isoforms and AlphaFold fragments are preserved. An explicit model version needs a matching download link in the provider response.
- If a replacement fails while a model is still visible, use **Keep current** to return to the named model and enable exports, or retry the requested structure.
- Opens local `.pdb`, `.cif`, `.mmcif`, `.bcif`, and `.gro` files.
- Shows chains, sequences, residues, ligands, colours, and molecular representations.
- Synchronizes residue selection across the sequence, editable Residues field, and 3D view; Ctrl/Cmd-click adds or removes residues and Shift-click selects a range.
- Supports residue selection, focus/isolation, chain visibility, and surface rendering. Author chain IDs and insertion codes are case-sensitive. For repeated author IDs, use the labelled chain controls, sequence or a 3D pick to disambiguate.
- Selecting a free ligand excludes amino acids of the same name in a polymer. Ligand types are display hints and do not establish biochemical function.
- Offers a white or black structure background, saved locally independently of the interface theme.
- Exports the visible model coordinates as PDBx/mmCIF and the current view as PNG. Use **Isolate** to restrict coordinates to a selection. The filename ends in `-subset.cif` when atoms were excluded, including hidden waters. Coordinate exports omit source annotations, full sequence records, assembly operations and explicit inter-residue connectivity. Keep the original file for those data.
- **Join Android Beta** opens the [ProtPeek Google Group](https://groups.google.com/g/protpeek-android-app) from the Chrome, Firefox and Zotero footer.
- No account, analytics, ads, telemetry, or ProtPeek-operated backend.

Article scanning and local-file processing happen on the device. Structure downloads contact RCSB PDB or AlphaFold DB only when you explicitly open a remote structure. Zotero may also check GitHub-hosted plugin-update metadata; these checks do not include document content.

## PDF articles

Open the **Article** tab while viewing a PDF in your browser. ProtPeek scans the text of all supported pages and PDF link destinations. Select an identifier to load its structure. Multiple occurrences of the same identifier share a result. An identifier in a citation can refer to an earlier study.

For automatic scanning, the open panel requests the active PDF URL again from the document host. The request keeps the URL query, omits cookies and referrers and refuses redirects. The document is parsed locally by a bundled PDF.js worker. No external viewer or ProtPeek server receives the PDF.

If an article requires a login, uses a custom viewer or opens from disk, choose **Open PDF** or drop a downloaded copy on **Article**. Press the refresh button to return to the active web page. The panel retains no PDF history.

Use Chrome 125 or later for PDFs, or Firefox desktop 140 or later. The browser scan accepts up to 32 MiB and 250 pages. Very dense documents can reach the text, link or time limits. Scans without a text layer may need OCR first. Password-protected documents require an unlocked copy. Zotero uses its own PDF text reader.

## GRO files

Open or drop a local `.gro` file in the **Open** tab. Mol* converts its coordinates
from nanometres to ångströms. A concatenated GRO file opens its first frame; there
is no trajectory playback. GRO does not contain chain identifiers or explicit
bond topology, so chains and bonds are inferred. Velocities are not displayed,
and triclinic box geometry is not reconstructed.

## Development

Use Node.js 24 and npm as in CI.

```sh
npm ci --ignore-scripts
npm run prepare
npm run dev:firefox
# or
npm run dev:chrome
```

Checks:

```sh
npm run typecheck
npm run lint
npm test
npm run build:firefox
npm run build:chrome
npm run verify:build
npm run build:zotero
npm run verify:zotero
```

The CI interface check renders both browser builds in Chromium over local HTTP
with simulated extension APIs. It does not verify native Firefox installation
or browser-specific extension API behavior. Zotero's native validation scope is
recorded separately in [VALIDATION.md](./zotero/VALIDATION.md).

Release archives for the browsers and Zotero:

```sh
npm run release
```

For Zotero publication, see the [release instructions](./zotero/README.md#publishing-a-zotero-release). CI publishes the verified `.xpi` after an explicit release tag or release commit.

For browser publication, CI publishes the Chrome ZIP, Firefox ZIP, and matching
source ZIP after a `browser-v<version>` tag or a main-branch commit containing
`[release-browser]`. Upload the browser ZIPs to the respective stores; Firefox
reviewers can rebuild from the extracted source ZIP with `npm ci --ignore-scripts`, `npm run prepare` and `npm run zip:firefox`. See [review notes](./docs/browser-review.md).

Main source areas:

- `src/article/` — identifier detection in article content
- `src/pdf/` — local PDF.js worker, bounded download and line-wrap handling
- `src/structures/` — identifier parsing and structure loading
- `src/viewer/` — Mol* integration
- `src/ui/` — side-panel UI
- `src/zotero/` and `zotero/` — desktop Zotero integration and plugin packaging
- `tests/` — Vitest test suite

See [CONTRIBUTING.md](./CONTRIBUTING.md) for contribution notes and [SECURITY.md](./SECURITY.md) for vulnerability reporting.

## Licence

ProtPeek source code is distributed under the [Mozilla Public License 2.0](./LICENSE).

The viewer uses [Mol*](https://molstar.org/). The browser builds include [PDF.js](https://mozilla.github.io/pdf.js/). Third-party licences are listed in [public/THIRD_PARTY_NOTICES.txt](./public/THIRD_PARTY_NOTICES.txt).
