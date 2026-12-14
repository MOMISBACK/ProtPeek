# ProtPeek for Zotero 0.1.12 (unreleased)

- Detect PDB identifiers in mixed EMDB/PDB lists and preserve explicit UniProt isoforms and AlphaFold fragments. The Article count now refers to detected identifiers.
- Check link destinations in local HTML and XHTML snapshots, including anchors with no identifier in the visible text. The extra pass is limited to 4 MiB, 60,000 markup delimiters and 5,000 absolute HTTP(S) links of up to 1,000 characters.
- Rejoin identifiers split across lines in PDF text, preserving UniProt isoforms and AlphaFold fragment and version suffixes. Zotero’s built-in PDF worker still reads all pages. The repair runs only on the extracted text in memory.
- Share one lifecycle listener per reader document so temporary selection menus can be discarded when they close.
- Separate free ligands from polymer residues with the same chemical code. Avoid highlighting unresolved sequence positions when selecting observed residues.
- Export visible coordinates from one model with matching chain records. Partial exports use `-subset.cif`. Keep the source deposit for assembly instructions and annotations.
- Clear stale loading messages after an error and prevent export of an earlier structure while its replacement has failed.

The [latest published XPI](https://github.com/MOMISBACK/ProtPeek/releases/download/zotero-v0.1.11/protpeek-zotero-0.1.11.xpi) remains 0.1.11. See [validation and limitations](./VALIDATION.md) for the automated coverage. The 0.1.12 build has not been tested in the native Zotero GUI.

---

# ProtPeek for Zotero 0.1.11

- Replace the footer action with **Join Android Beta** and open the ProtPeek Google Group through Zotero's external-browser callback.
- Prefer an available local attachment when a paper's preferred PDF has not been downloaded. Explicitly selected attachments retain their existing download message.
- Apply the shared bounded-download and case-sensitive chain-selection fixes.

Install `protpeek-zotero-0.1.11.xpi` through **Tools → Plugins → Install Plugin From File…**, then reopen the ProtPeek window.
This release is covered by automated bridge, scan, selection and package checks. A fresh native Zotero GUI test has not been performed.

# ProtPeek for Zotero 0.1.10

- Bring the Zotero viewer up to the browser 0.1.16 interface: the blue light/dark
  palette, GroEL icon, top **Article / Open / Structure** tabs and detected-ID count.
- Add the shared **Auto rotate** and **Expand viewer** controls, with Escape to
  collapse, and the compact Reset view icon.
- Keep **Share & feedback** at the bottom left. It opens the ProtPeek GitHub
  project in the system browser, rather than Chrome or Firefox review pages.
- Restore browser-equivalent **Download structure** (PDBx/mmCIF) and **Save image**
  (PNG) through Zotero’s native Save As dialog. Cancelling does not write a file;
  replacing an existing file requires confirmation in the system dialog.
- Retain Zotero's HTML display menus, local PDF/HTML scanning, file formats,
  sequence/residue selection and saved White/Black background preference.

Install `protpeek-zotero-0.1.10.xpi` with **Tools → Plugins → Install Plugin
From File…**. Close and reopen the ProtPeek window after upgrading. The update
feed remains manual; this release does not enable automatic plugin updates.

Automated menu/bridge/entry-point checks and XPI package verification cover this
release. Native Zotero 7/8/10 GUI behaviour for 0.1.10 has not been re-tested.
Native file-dialog rendering and real filesystem exports for 0.1.10 have not
been exercised in a Zotero GUI; the export adapter is covered by mocked-host
regression tests.

---

# ProtPeek for Zotero 0.1.9

- Add the higher-contrast ProtPeek icon to the PDF reader toolbar and item pane.
- Add a **Share feedback** link below the scan status on the **Page** screen
  before a structure is loaded. It opens the same feedback form as the browser
  extensions in the system browser.

Install `protpeek-zotero-0.1.9.xpi` with **Tools → Plugins → Install Plugin
From File…**. Close and reopen the ProtPeek window after upgrading.

Verified in Zotero 10.0.8 on Linux with the packaged XPI. Both icons loaded
and the feedback link disappeared after loading a local structure. The click
test intercepted Zotero's external-browser call and checked the URL.

---

## ProtPeek for Zotero 0.1.8

Released on 1 November 2026.

- Use a continuous border for the file-drop area and drag-and-drop overlay.
- Show supported formats as `PDB / CIF / mmCIF / BCIF / GRO`.
- Include the approved article-and-protein icon in the plugin and Zotero controls.

Install `protpeek-zotero-0.1.8.xpi` with **Tools → Plugins → Install Plugin
From File…**. Close and reopen the ProtPeek window after upgrading.

Native Zotero GUI testing for 0.1.8 has not been performed.

---

## ProtPeek for Zotero 0.1.7

Released on 24 October 2026.

- Prevent chain selections from mixing author and label chain identifiers in
  mmCIF files. Focus, isolation and visibility use the same exact chain match.
- Distinguish ordinary author residue numbers from insertion-coded residues:
  selecting `A:6` no longer includes `A:6A`.
- Add regression checks using the real Mol* parser and selection engine.
- Refresh build/test tooling and vulnerable transitive dependencies within the
  existing major versions. The browser review invitation remains browser-only.

Install `protpeek-zotero-0.1.7.xpi` with **Tools → Plugins → Install Plugin
From File…**. Close and reopen the ProtPeek window after upgrading.

Automated shared-engine tests and XPI verification cover this release;
native Zotero GUI testing for 0.1.7 has not been performed.

---

## ProtPeek for Zotero 0.1.6

Released on 15 October 2026.

- Prevent the **RESIDUES** label from being obscured by its text input in
  narrow ProtPeek windows. The shared responsive editor uses an intrinsic-width
  label column and moves secondary controls beneath the field.
- Link the visible label to the input for improved accessibility.
- Keep 0.1.5 sequence and 3D selection behaviour unchanged.

Install `protpeek-zotero-0.1.6.xpi` with **Tools → Plugins → Install Plugin
From File…**. Close and reopen the ProtPeek window after upgrading.

The shared UI and packaging run through automated CI; native Zotero GUI
testing for 0.1.6 has not been performed.

---

## ProtPeek for Zotero 0.1.5

Released on 15 October 2026.

- Synchronize clicks in the protein sequence with the editable **Residues**
  input and Mol* selection.
- Ctrl/Cmd-click toggles residues, Shift-click selects a range, and multiple
  selected residues remain visible in the sequence.
- Typed residue selections apply only when explicitly confirmed with Select
  or Enter. Invalid drafts no longer replace a valid selection.
- Show 3D-picked residue identifiers in the same input; handle author residue
  numbers and insertion-code suffixes without conflating distinct residues.
- Remove the redundant selection caption while retaining the responsive
  inspector and the less prominent White/Black controls.

Download `protpeek-zotero-0.1.5.xpi` and install it using **Tools → Plugins →
Install Plugin From File…**. Close and reopen the viewer after updating.

The shared automated tests validate the UI logic and generated Zotero package.
Native Zotero 0.1.5 behavior has not been separately exercised; see
[validation limits](./VALIDATION.md).

## 0.1.4

Released on 9 October 2026.

- Open local GROMACS `.gro` coordinate files through the Open tab or drag and drop.
- Use Mol*'s bundled GRO reader, including conversion of nanometres to ångströms.
- Display the first frame of a concatenated GRO file, with inferred chain IDs and
  bonds. Trajectory playback, velocities, explicit topology, and triclinic box
  geometry are outside this viewer's GRO support.

Download `protpeek-zotero-0.1.4.xpi` and install it through **Tools → Plugins →
Install Plugin From File…**. Close and reopen the ProtPeek viewer after updating.
See [the validation report](https://github.com/MOMISBACK/ProtPeek/blob/zotero-v0.1.4/zotero/VALIDATION.md)
for checks and platform limits.

## 0.1.3

Released on 9 October 2026.

- Improve PDB detection for accession-number wording, suffix labels, annotated
  lists, Oxford commas, and official structure URLs/DOIs.
- Harmonize the viewer's typography, controls, and light/dark colours with the
  browser extensions, including stronger small-text contrast.
- Add White / Black background choices in Customize view, independent of the
  interface theme. The choice is saved locally in Zotero preferences and survives
  viewer reopening and Zotero restarts.
- Keep structure-download and PNG-capture buttons omitted from Zotero.

Download `protpeek-zotero-0.1.3.xpi` and install it through **Tools → Plugins →
Install Plugin From File…**. Close and reopen the ProtPeek viewer after updating.
No new PDF-processing or automatic residue/mutation-detection feature is added.
See [the validation report](https://github.com/MOMISBACK/ProtPeek/blob/zotero-v0.1.3/zotero/VALIDATION.md)
for checks and platform limits.

## 0.1.2

Released on 8 October 2026.

- Remove the structure-download and PNG-capture buttons from the Zotero viewer toolbar.
- Keep Reset view and the structure-inspection controls available.

Download `protpeek-zotero-0.1.2.xpi` through Zotero's plugin installer.

## 0.1.1

Released on 8 October 2026.

- Replace unreliable native select menus with accessible HTML popup controls.
- Add keyboard navigation, menu cleanup and disabled-state synchronization.

## 0.1.0

Initial installable Zotero prototype: local PDF/HTML scanning, identifiers,
Mol* structure inspection and explicit local or remote structure loading.
