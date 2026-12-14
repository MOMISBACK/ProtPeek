# Zotero prototype validation

Historical native checks are version-specific; the most recent recorded
native icon/feedback check is 0.1.9 (see RELEASE_NOTES.md).

## Version 0.1.12 (unreleased)

**No native Zotero GUI test has been run for 0.1.12.** The checks below cover code paths with simulated Zotero services and a separate Firefox test. Earlier desktop results apply only to the versions named below.

- All 63 tests in the eight Zotero suites passed in the targeted run. They cover attachment selection, full-document PDF extraction through a mocked worker, HTML link extraction, menu controls, viewer preferences and export callbacks.
- The PDF integration test supplies wrapped PDB, UniProt and AlphaFold identifiers through a simulated `PDFWorker.getFullText` call. It expects exactly `7YWY`, `P04637-2` and `AF-P04637-2-F1-model_v6`. A separate test checks that the same line breaks in HTML stay untouched. An in-memory Vite build included the shared text normalizer in the plugin bootstrap. Neither the bootstrap nor the viewer bundled any modules from `pdfjs-dist`. Zotero provides its own PDF engine.
- A simulated reader created and discarded 1,000 selection menus in one document. It registered one page-hide listener. Shutdown removed the listener and active plugin controls while preserving an unrelated button. This checks control ownership and listener counts. It does not measure heap usage in Zotero.
- The HTML reader ran separately in a privileged Firefox 153.8.0 window on Linux using a temporary profile. It extracted both anchor destinations from a local test file. A local HTTP server observed the explicit control request and no requests for the anchor, image, iframe, object, stylesheet, CSS import, prefetch or scripts in the snapshot. The test used the same bounded file read and inert template as the plugin.
- Link enrichment inspects the first 4 MiB of local HTML or XHTML. It skips documents with over 60,000 opening angle brackets in that prefix and accepts up to 5,000 absolute HTTP(S) links of at most 1,000 characters. Links outside these limits can be missed. These limits apply only to HTML links.

### Native checks still needed

1. Install the development XPI in a disposable Zotero profile. Open a multi-page PDF with an identifier split across two lines. Compare the detected identifier with the printed accession and verify the isoform suffix. Open an HTML snapshot containing a structure link labelled “here”. Check the reader toolbar, selection menu, article count, rescan and plugin shutdown.
2. Open 6CSE, isolate the free ALA ligand and save through the system dialog. Reopen the `-subset.cif` file and verify six ligand atoms, no polymer atoms and no assembly definitions referencing removed chains. On 7YWY, verify that `a:197` and `A:197` retain their distinct author chain IDs.
3. Try a failed replacement, confirm that no stale download is available, then reopen a valid model. Check PNG and coordinate exports, cancellation and overwrite confirmation on each target platform. Mocked callbacks cannot establish native file-dialog or WebGL behaviour.

## Version 0.1.11 audit and Android beta link

The shared footer is **Join Android Beta** and its fixed destination is
`https://groups.google.com/g/protpeek-android-app`. The packaged viewer and
privileged host callback are both checked for this destination. Zotero still
opens it in the external browser, without article or structure parameters.

Regression tests cover missing preferred PDFs with a usable local attachment,
case-sensitive author chain IDs, and bounded network response bodies.
Current validation is automated; no fresh native Zotero GUI test was run.
Historical GUI results below apply only to their recorded versions.

## Version 0.1.10 browser-interface alignment

The XPI is built from the shared browser 0.1.16 UI and molecular viewer. It
includes the blue light/dark palette, GroEL toolbar/icon assets, three top tabs,
detected-identifier count, Auto rotate, Expand viewer, the Reset view icon and
persistent Share & feedback link. Zotero routes this link through its external
URL bridge to the GitHub project page; it does not use browser-store reviews.

Automated checks exercise the existing Zotero HTML menu adapter (pointer and
keyboard use, programmatic rollback, disabled-state changes, disposal), pinned
PDF/HTML scans and bridge behaviour, plus the Zotero entry-point composition.
Package verification checks the bundled shared controls, matching manifest,
local scripts, icons, XML and ZIP integrity. These checks run without a native
Zotero GUI and do **not** establish native Zotero 7 or 8 runtime validation.
The manifest retains its existing desktop Zotero 7–10 API target.

The privileged-window timer adapter still loads before Mol*. Native exports use
Zotero’s documented `filePicker.mjs` wrapper and the Firefox `IOUtils.write`
API. The adapter validates the suggested filename, MIME type and PNG data,
opens Save As, writes only after confirmation and distinguishes creation from
confirmed replacement. Mocked-host tests cover cancellation, concurrent
requests, invalid payloads, exact UTF-8/binary bytes, write failure recovery and
a closed viewer. The shared application tests cover callback delegation and
save failures; the Zotero entry-point tests check both save callbacks and menu
cleanup. These checks do not establish real platform file-dialog behaviour or
actual native filesystem export success.

The plugin update feed remains deliberately empty for manual updates. No browser-extension or Android behaviour is changed by
this Zotero-specific release.

## Version 0.1.7 selection precision fixes

Regression tests parse synthetic mmCIF structures with the real Mol* reader
and run the generated selection schemas through Mol*'s selection engine.
They check crossed author/label chain identifiers and distinguish an ordinary
residue number from residues with insertion codes. The shared selectors also
serve focus, isolation and chain visibility. All 416 tests, TypeScript and
ESLint pass. Both browser builds and the XPI pass package verification, and
`npm audit` reports zero known vulnerabilities; there has been **no native Zotero 0.1.7 GUI test**.

## Version 0.1.6 label-layout hotfix

The 0.1.6 shared sidepanel stylesheet uses a two-column grid on narrow views.
The RESIDUES label receives its natural width and its text bounding box is
checked against the input bounds in the production browser builds. This
regression test covers multiple widths and light/dark themes. Zotero includes
the same shared UI, but there has been **no native Zotero 0.1.6 GUI test**.

## Version 0.1.5 shared selection changes

The 0.1.5 Zotero XPI bundles the same sequence/selection UI as Chrome and Firefox.
Unit tests cover sequence clicks, Ctrl/Cmd toggles, Shift ranges, editable text
commit, 3D picks, insertion-coded author numbering and failure handling. The CI
also checks that the Zotero XPI builds and passes package verification. This is
**not** a claim of native Zotero 0.1.5 testing: the native results below refer to
the earlier versions stated in their headings.


## Historical automated checks (391-test baseline)

- TypeScript type checking and ESLint passed.
- All 34 Vitest suites passed: 391 tests, including GRO coordinate conversion, concatenated frames, optional velocities, inferred chains, author residue numbering, and mmCIF export naming, plus including the improved shared PDB scanner, attachment extraction, all-page PDF scanning, missing files, empty text, pinned-document/race handling, the Zotero menu adapter, and the persistent background preference's narrow bridge, malformed-value handling, and reopen behaviour.
- Chrome and Firefox extension builds and `verify:build` passed.
- `build:zotero` and `verify:zotero` passed. The XPI contains the bootstrap lifecycle hooks, valid Zotero manifest, local HTML and Mol* assets, locales, icons, and license notices; ZIP integrity and window XML were verified.
- No npm dependencies were added.

## Native Zotero integration check (0.1.0)

The packaged XPI was installed using Zotero's actual AddonManager in Zotero **10.0.6 for Linux x86-64**, with a fresh isolated test profile, synthetic references, a seven-page PDF, and the existing `tests/fixtures/minimal.cif` structure. The desktop ran under Xvfb with software rendering. A temporary startup hook launched the test driver; it was not included in the plugin or committed to this repository.

| Check | Result |
| --- | --- |
| Packaged XPI installs and becomes active | Passed |
| Tools menu opens the native ProtPeek window | Passed through the same registered open function |
| Shared Page / Open UI and local-file input load | Passed |
| PDF scan reaches page 7 and detects 1CRN, 1AON, and P0A6F5 | Passed |
| Local mmCIF loads into Mol* and renders a WebGL canvas | Passed |
| Actual Zotero PDF reader contains the ProtPeek toolbar button | Passed |
| Registered selection-popup callback offers Open for 1CRN | Passed |
| Disable closes the viewer and removes menu and reader controls | Passed |
| Re-enable registers one menu without duplicates | Passed |

Native verification exposed two integration issues that are fixed in this package: Firefox privileged windows supply a null `postMessage` source, so the Zotero entry point provides Mol*'s supported timer-based scheduler; and initial `about:blank` navigation must not release window/control tracking before the real document loads. Lifecycle tracking now checks the relevant document and removes its listeners on shutdown.

## Native menu and upgrade check (0.1.1)

The 0.1.1 XPI was tested in the same Zotero 10.0.6 Linux runtime with isolated profiles and the local mmCIF fixture. Pointer input used the desktop window's mouse-event API, rather than calling the menu handlers directly. The upgrade test first installed the exact published 0.1.0 release package and opened its viewer, then installed 0.1.1 through AddonManager.

| Check | Result |
| --- | --- |
| Install 0.1.1 over the published 0.1.0 package | Passed; addon active at version 0.1.1 |
| Upgrade closes the old viewer and loads the new controls | Passed |
| Cartoon / Surface representation changes | Passed |
| Chain / Uniform / Residue type colour changes | Passed |
| Selected-residue Sticks / Ball & stick changes | Passed |
| Selection styles disabled without a selection | Passed |
| Isolation disables global menus; Show all restores them | Passed |
| Outside pointer closes a menu | Passed |
| Menus remain usable in a 380-pixel-wide viewer | Passed; layout inspected |
| Viewer operations finish without JavaScript errors | Passed |
| Disable closes the viewer and disposes its controls | Passed |

Zotero's native select popups were unreliable in the privileged viewer iframe. Version 0.1.1 replaces those popups with HTML controls in Zotero while preserving the shared selects and their existing change handlers.

## Native toolbar check (0.1.2)

The 0.1.2 XPI was installed in a fresh isolated Zotero 10.0.6 Linux profile. After rendering the local mmCIF fixture, the structure-download and PNG-capture buttons were absent from the viewer DOM. Reset view remained visible and enabled, and completed successfully through pointer input. Representation, colour, selection, isolation/restoration, narrow-window, and disable-cleanup checks also passed without JavaScript errors.

## Native viewer and preference check (0.1.3)

The 0.1.3 XPI was tested in Zotero **10.0.6 Linux x86-64**, using an isolated
profile, a synthetic local HTML attachment, and the local structure fixtures.
All **59 checks passed**: 51 installation/upgrade/viewer checks and eight checks
after restarting the same Zotero profile. Test instrumentation stayed outside
the repository and plugin package.

| Check | Result |
| --- | --- |
| AddonManager installs 0.1.3 over 0.1.2 and closes the old viewer | Passed |
| Improved PDB wording and links in a local HTML attachment | Six expected identifiers detected |
| Local structure loads and renders in Mol* | Passed |
| White / Black choices change the actual WebGL canvas | Corner pixels verified as RGB 255/255/255 and 0/0/0 |
| Reset and structure replacement preserve the background | Passed |
| Closing/reopening the viewer preserves the background | Passed |
| Restarting Zotero preserves the background | Passed in the same profile |
| Interface switches between light/dark while the canvas stays black | Passed; interface pixels changed |
| Menus and background controls at 380 and 300 px | Passed without horizontal document overflow |
| Structure-download and PNG-capture buttons remain absent | Passed |
| Disable removes the viewer, Tools menu, and plugin API | Passed |

The background uses only `extensions.protpeek.viewerBackground` in local Zotero
preferences. Unit tests also cover unset/malformed values and repair of a
manually changed preference type. No new PDF-processing or automatic
residue/mutation-detection feature is included.

## Native GRO check (0.1.4)

The 0.1.4 XPI was installed in Zotero **10.0.6 Linux x86-64**, using a fresh
isolated profile and `tests/fixtures/minimal-two-frame.gro`. All **12 checks
passed**, without viewer errors or unhandled promise rejections. The packaged
viewer advertised and accepted GRO files, rendered visible molecular geometry
on its real WebGL canvas, and exposed the observed sequence AGVK on inferred
chain A with author residue numbers 41–44. Residue 42 could be selected. The
Zotero structure-download and PNG-capture buttons remained absent. Test
instrumentation stayed outside the repository and plugin package.

Separate shared-model tests verify conversion from nanometres to ångströms,
first-frame representation without merging concatenated frames, optional
velocities, and chain inference from residue-number discontinuities. The
browser rendering harness also checks the real GRO load and mmCIF export path.
GRO has no chain identifiers or explicit bond topology; those are inferred.
Trajectory playback, velocity display, explicit topology loading, and triclinic
box reconstruction are outside this release's support.

## Remaining verification boundaries

- Windows, macOS, and Zotero 7, 8, and 9 have not been run here. The manifest targets their desktop APIs; that is not a platform test result.
- Native testing used a local structure. Remote RCSB/AlphaFold loads retain the existing browser loaders and their tests; a live provider download was not exercised in this native test.
- Full text-selection interaction and native file-open dialogs were not automated.
- OCR, EPUB, and password-protected PDF extraction are not verified features. Missing local files and empty extractable text have explicit fallback messages.

This is an installable prototype, with the above limits recorded for review.


## Native export API references (0.1.10)

- [Zotero 7 developer changes](https://www.zotero.org/support/dev/zotero_7_for_developers):
  privileged file I/O uses IOUtils, and FilePicker is imported from
  `chrome://zotero/content/modules/filePicker.mjs`.
- [Official FilePicker implementation](https://github.com/zotero/zotero/blob/main/chrome/content/zotero/modules/filePicker.mjs):
  asynchronous Save As with `modeSave`, `returnOK`, `returnReplace`, and a selected path.
- [Firefox IOUtils migration guide](https://firefox-source-docs.mozilla.org/dom/ioutils_migration.html):
  `mode: 'create'` refuses to replace a file; `mode: 'overwrite'` is used only after
  FilePicker confirms replacement.
