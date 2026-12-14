# ProtPeek for Zotero

A desktop Zotero plugin built from the same identifier scanner, loaders, UI, and Mol* viewer as the ProtPeek browser extension. The source tree targets **0.1.12 (unreleased)**. The latest published download is **0.1.11**.

## Install the published version

1. Download [protpeek-zotero-0.1.11.xpi](https://github.com/MOMISBACK/ProtPeek/releases/download/zotero-v0.1.11/protpeek-zotero-0.1.11.xpi) from the [Zotero 0.1.11 release](https://github.com/MOMISBACK/ProtPeek/releases/tag/zotero-v0.1.11). In Firefox, **right-click → Save Link As…** to download the file rather than trying to install it as a Firefox extension. The download is already an `.xpi`; do not unzip it.
2. In Zotero, open **Tools → Plugins**.
3. Drag the `.xpi` into the Plugins window, or use **Install Plugin From File…** in its settings menu.
4. Open a PDF and click **ProtPeek** in the reader toolbar. Alternatively, select a paper and use **Tools → ProtPeek — Protein structures** or the **ProtPeek** section of the item pane.

To replace an older version, install the new XPI through the same Plugins window. Close the old ProtPeek viewer before reopening it.

The manifest targets the desktop Zotero 7–10 plugin APIs. The package is intended for Windows, macOS, and Linux; native-platform verification and any remaining limitations are recorded in [VALIDATION.md](./VALIDATION.md). It does not extend Zotero's website or mobile apps.

For development builds, each successful [CI run](https://github.com/MOMISBACK/ProtPeek/actions/workflows/ci.yml) also provides a `protpeek-zotero` artifact. GitHub requires sign-in to download that ZIP; unzip it to obtain the `.xpi`.

## Changes in the 0.1.12 development build

- **Article** counts detected identifiers. ProtPeek checks model availability when you open a result. It retains explicit UniProt isoforms and AlphaFold fragments. An unavailable requested model produces an error.
- Zotero’s own PDF worker reads every page. Before scanning that text, ProtPeek rejoins recognisable identifiers split by line wrapping. For example, `P04637-` at the end of one line followed by `2` on the next retains the isoform suffix. This step runs in memory and leaves the PDF and Zotero index untouched. The plugin does not include a separate PDF engine or OCR.
- The HTML and XHTML scanner also reads absolute HTTP(S) links from the saved attachment, including links labelled “here”. A separate, inert HTML template keeps its scripts and embedded resources inactive. The link pass reads up to the first 4 MiB, skips markup with more than 60,000 opening angle brackets and considers up to 5,000 links of at most 1,000 characters each. Text extraction continues if this pass fails. The link pass does not inspect PDF annotations.
- Selecting a free ligand such as ALA excludes alanine residues in proteins. The sequence display distinguishes an observed residue from an unresolved position with the same number.
- **Download structure** exports the visible atomic coordinates of one model. Use **Isolate** to restrict the export to a selection. An export with fewer atoms than the loaded model uses a filename ending in `-subset.cif`. Keep the original file for biological assembly definitions, sequence annotations and connections that the coordinate export omits.
- A failed replacement identifies any structure still displayed. Coordinate and image exports are disabled while the error is unresolved.
- Temporary reader menus share one lifecycle listener per document. Closing the reader or disabling the plugin removes its controls.

## Usage

- **Article:** scan the selected paper's local PDF or HTML attachment for contextual PDB, UniProt, and AlphaFold identifiers. PDFs are scanned in full, including pages beyond Zotero's full-text index limit.
- Click a detected identifier to download and display its structure. Selecting an exact identifier in the PDF also offers an **Open … in ProtPeek** action.
- **Join Android Beta**, at the bottom left of every tab, opens the [ProtPeek Android beta group](https://groups.google.com/g/protpeek-android-app) in your system browser. The link does not include paper or structure data.
- **Open:** enter a PDB, UniProt, or AlphaFold identifier, or load a local `.pdb`, `.cif`, `.mmcif`, `.bcif`, or `.gro` file.
- Clicking a residue in the sequence populates **Residues**; Ctrl/Cmd-click toggles residues, Shift-click selects ranges, and the input stays synchronized with 3D picks. Typed selections apply only on **Select** or Enter.
- **Structure:** return to the loaded model through the third top tab. The Article badge counts identifiers detected in the pinned document.
- The chain, sequence, residue, ligand, representation, colour, focus, and Reset view tools are available. **Auto rotate** toggles native Mol* rotation; **Expand viewer** fills the ProtPeek window and Escape restores the controls. **Download structure** saves the current visible structure as PDBx/mmCIF, and **Save image** saves the current view as PNG. Both open a native Save As dialog; cancelling writes nothing. Replacement is confirmed by the system dialog.
- **Customize view → Background:** choose White or Black independently of the interface theme. The choice is saved locally in Zotero preferences and retained after changing structures, resetting the view, closing the viewer, or restarting Zotero.
- The structure-display menus support pointer clicks and keyboard selection: arrows navigate, Enter selects, and Escape closes a menu. Selected-residue styles become available after a chain, ligand, or residue selection; global display menus are disabled while a selection is isolated.

The viewer opens in a non-modal window so the PDF remains visible. The document name at the top identifies the scanned attachment. Each viewer is pinned to that document; to switch papers, open ProtPeek from the other paper. The refresh button rescans the pinned document.

For GRO coordinate files, ProtPeek displays the first frame and converts
nanometres to ångströms through Mol*. Chain identifiers and bonds are inferred;
trajectory playback, velocities, explicit topology, and triclinic box geometry
are not displayed.

## Privacy and boundaries

- No account, API key, analytics, or ProtPeek backend.
- Document text, library metadata, and local structures stay on the computer.
- Only the viewer background choice is saved in a namespaced local Zotero preference; it contains no article text or structure history.
- Scanning does not send identifiers to a structure service. A remote request occurs only after an explicit Open action.
- Requests are limited to the existing RCSB PDB and AlphaFold DB origins. Executable viewer code, including Mol*, is bundled locally.
- The integration does not create, edit, or delete Zotero references, notes or annotations, and it does not alter the source attachment or structure file. Explicit structure/image exports write only to the destination you choose in Save As. It does not use Zotero's Web API.
- Zotero requires an update URL in the plugin manifest and may check GitHub for plugin-update metadata. No document content is included in these checks. This prototype's update feed is empty; install updates manually from the release downloads.
- Zotero's own synchronization and networking are independent of this plugin.

Missing attachments must first be downloaded using Zotero. Image-only PDFs require OCR performed separately; ProtPeek does not include OCR. Password-protected PDFs may require manual identifier entry. EPUB scanning is outside this prototype. Detection is contextual and cannot guarantee that every structure mentioned in an article will be found.

## Build

Use Node.js 24, npm, and Python 3 (standard library only for ZIP packaging):

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build:zotero
npm run verify:zotero
```

The development build writes `release/protpeek-zotero-0.1.12.xpi` and unpacks the plugin into `.output/zotero/`. The Zotero package uses the shared text normalizer and keeps PDF extraction in Zotero.

The build aliases `wxt/browser` to a Zotero adapter for the shared UI. Session communication stays in memory; the background choice uses a narrow preference getter/setter. The viewer bridge exposes attachment scanning, this display preference, and callbacks to open the project page in the system browser. Lifecycle cleanup removes controls, unregisters reader hooks and the item-pane section, and closes viewer windows when disabled.

The Zotero entry point also provides a timer-based `setImmediate` implementation before loading Mol*. This avoids Firefox's privileged-window `postMessage` source restriction while keeping the browser-extension build unchanged.

## Publishing a Zotero release

Update `zotero/manifest.json` and [RELEASE_NOTES.md](./RELEASE_NOTES.md), then merge the changes into `main`. When ready to publish 0.1.12, tag the validated commit and push that tag. Update the public download links once the release artifact is available.

```sh
git tag zotero-v0.1.12
git push origin zotero-v0.1.12
```

Alternatively, include `[release-zotero]` in the commit or merge message on `main`. CI then creates the matching release tag at that validated commit.

CI runs its checks and both browser builds, builds and verifies the Zotero package, and publishes that exact artifact as a GitHub prerelease. Publication fails if a supplied tag, source manifest, or packaged manifest versions differ. Ordinary branch pushes and pull requests only produce development artifacts.

Zotero uses its own `zotero-v…` tags independently of browser release versions. The plugin-update feed remains manual for this prototype.

Reference documentation: [Zotero plugin development](https://www.zotero.org/support/dev/client_coding/plugin_development), [reader and item-pane APIs](https://www.zotero.org/support/dev/zotero_7_for_developers), and [Zotero 10 developer changes](https://www.zotero.org/support/dev/zotero_10_for_developers).
