# Browser 0.1.19

- Open ProtPeek alongside a public PDF to find PDB, UniProt and AlphaFold identifiers in the text and links. The extension requests the active PDF from its host without browser cookies or a referrer and scans the document locally.
- Choose **Open PDF** or drop a local copy on **Article** for downloaded or restricted papers. Refresh to return to the web page.
- Recognize identifiers split across lines, keep explicit isoforms, and discard stale PDF results after navigation. Jumping within an open PDF does not request the same file again.
- Use Chrome 125+ or Firefox desktop 140+ for PDF scanning. The browser reader supports text-based PDF files up to 32 MiB and 250 pages.
- Preserve the existing host and browser API permissions. The Firefox data disclosure now includes the active PDF URL requested from its original host. Review the [privacy details](./PRIVACY.md).

This build also includes the changes prepared for 0.1.18 below.

## Changes since 0.1.17

- Select free ligands independently of polymer residues. Preserve author ID case, insertion codes and the identity of chains with a shared author ID. Limit sequence highlights to observed residues.
- Export visible coordinates with matching chain and entity tables. Name partial exports `-subset.cif`. Reopen asymmetric residue selections across multiple copies of a polymer.
- Detect mixed PDB/EMDB lists and printed links, filter years in prose, and preserve explicit UniProt isoforms, AlphaFold fragments and versions. Report unavailable models and failed downloads.
- Scan from the active panel, discard stale results after tab switches or closure, and count identifiers in the Article badge. Serialize updates to review preferences.
- Identify the model retained after a failed replacement. Require an explicit return to that model before enabling exports. Clear loading indicators after cancellation and WebGL errors.
- Refresh development dependencies. The release adds no browser permissions or runtime dependencies.

# Browser 0.1.17

- Replace the footer action with **Join Android Beta**, linking to the public ProtPeek Google Group.
- Stop oversized structure downloads while reading the response body, including servers without a reliable Content-Length.
- Preserve case-sensitive chain IDs in residue selections so `A` and `a` remain distinct.

# Browser 0.1.16

- Replace the separate footer links with one Share & feedback link to the current browser’s extension listing.
- Align its text with the left edge of Customize view.

# Browser 0.1.15

- Keep the full sequence visible below the sticky Customize view header in very short panels.
- Verify the moved selection-style menu during browser layout checks.

# Browser 0.1.14

- Compact Customize view and keep more space for the molecular viewer.
- Group residue selection actions, style and colors together using the existing visible labels.
- Distinguish the current chain from visibility and keep it in the horizontal list when selected.
- Replace Reset view with an accessible icon.
- Rename the footer review link to Feedback and add Share for the current browser’s extension listing.
- Use a neutral cursor when Structure is unavailable because no structure is open.

# Browser 0.1.13

- Harmonize light and dark surfaces, text, borders and fields with the blue palette.
- Use the approved GroEL-only blue-and-white icon.
- Recognize PDB accessions in Cell-style PDB/EMDB availability statements and parenthesized PDB labels.
- Align manual rescans with the currently active article before accepting results.
- Keep the three top tabs, count badge, viewer controls and browser-specific reviews from 0.1.12.

# Browser 0.1.12

- Move Article, Open and Structure to the top and show the current article’s detected-structure count.
- Apply the blue accent and the original blue ribbon icon.
- Add native Mol* auto rotation and an expandable viewer with Escape to collapse.
- Keep Share feedback at the bottom left and link it to reviews for the current browser.
- Retain the existing article content, loading options and molecular inspection controls.

# ProtPeek browser extensions 0.1.11

- Add a discreet **Share feedback** link below the scan status on the empty
  Page screen. It opens the feedback form in a new tab.

## Packages

- Chrome `ProtPeek-0.1.11-chrome.zip`
- Firefox `ProtPeek-0.1.11-firefox.zip`
- Firefox reviewer sources `ProtPeek-0.1.11-sources.zip`

---

## Version 0.1.10

- Improve toolbar visibility without changing the approved article-and-protein
  mark or its store icon.
- Use a thin light keyline for the default toolbar icon on light and dark bars.
- Supply pale 16/32 pixel Firefox toolbar icons through `action.theme_icons` so
  Firefox can select them when the toolbar uses light text.
- Keep toolbar variants separate from the normal store/management icons.

## Packages

- Chrome: `ProtPeek-0.1.10-chrome.zip`
- Firefox: `ProtPeek-0.1.10-firefox.zip`
- Firefox reviewer sources: `ProtPeek-0.1.10-sources.zip`

Store publication is separate from these GitHub release packages.
Zotero remains at 0.1.8; this change concerns browser toolbar buttons.

---

## Version 0.1.9

- Replace the file-drop area's dashed outline with a continuous border, including
  the drag-and-drop overlay.
- Separate supported formats with slashes: `PDB / CIF / mmCIF / BCIF / GRO`.
- Include the approved article-and-protein icon at all extension sizes.

## Packages

- Chrome: `ProtPeek-0.1.9-chrome.zip`
- Firefox: `ProtPeek-0.1.9-firefox.zip`
- Firefox reviewer sources: `ProtPeek-0.1.9-sources.zip`

Store publication is separate from these GitHub release packages.
The shared visual changes are also released in Zotero 0.1.8.

---

## Version 0.1.8

- Resolve chain selections using the chain's author/label identity instead of
  matching both identifier namespaces independently. Crossed mmCIF author and
  label chain IDs no longer add an unrelated chain to a selection.
- Match an absent PDB insertion code explicitly: selecting `A:6` no longer also
  selects `A:6A`. Explicit insertion-coded targets retain their exact identity.
- Apply the same precise selectors to focus, isolation and chain visibility,
  including the visible structure used for browser exports.
- Include the store metadata and delayed review invitation prepared in 0.1.7.
- Update Vite, Vitest and vulnerable transitive dependencies within the existing
  major versions, without adding runtime services or permissions.

## Packages

- Chrome: `ProtPeek-0.1.8-chrome.zip`
- Firefox: `ProtPeek-0.1.8-firefox.zip`
- Firefox reviewer sources: `ProtPeek-0.1.8-sources.zip`

Store publication is separate from these GitHub release packages.
The shared selection fixes are also released in Zotero 0.1.7.

---

## Version 0.1.7 (included in 0.1.8)

- Rename the browser packages to **ProtPeek – Protein Structure Viewer**, retain
  **ProtPeek** as the short name, and clarify the store summary.
- Add a non-blocking review invitation after at least seven days and five distinct
  days with a successfully displayed structure. Failed loads and merely opening
  the panel do not count.
- Offer **Leave a review**, **Later**, and **Don't ask again**. At most two
  invitations are shown, separated by 30 days, even when ignored. Opening the
  store review page or opting out stops future invitations.
- Store only local scheduling values; no analytics, new permissions, or network
  requests are added. The appropriate store opens only on an explicit click.
- The review invitation is browser-only; Zotero remains at version 0.1.6.

## Packages

- Chrome: `ProtPeek-0.1.7-chrome.zip`
- Firefox: `ProtPeek-0.1.7-firefox.zip`
- Firefox reviewer sources: `ProtPeek-0.1.7-sources.zip`

Store publication is separate from these GitHub release packages.

---

## Version 0.1.6

- Fix the **RESIDUES** label overlapping the input field in narrow side panels.
  The editor now reserves the actual label width and places selection controls
  on separate rows when there is not enough horizontal space.
- Associate the visible label with its input for mouse and assistive technology.
- Add Chromium-rendered regression checks for actual label text bounds at
  narrow and wide panel sizes, in dark and light themes.
- No changes to protein selection semantics, extension permissions or remote endpoints.

## Packages

- Chrome: `ProtPeek-0.1.6-chrome.zip`
- Firefox: `ProtPeek-0.1.6-firefox.zip`
- Firefox reviewer sources: `ProtPeek-0.1.6-sources.zip`

Store publication is separate from these GitHub release packages.

---

## Version 0.1.5

- Selecting a residue in the protein sequence now fills the editable **Residues** field
  immediately and applies the selection to the 3D structure.
- Ctrl/Cmd-click toggles additional sequence residues; Shift-click selects a contiguous
  sequence interval. Multiple selected residues stay highlighted in the virtualized sequence.
- Manual residue expressions apply on **Select** or Enter; invalid expressions leave the
  previous committed selection untouched.
- Clicking a residue in the 3D viewer updates the same input and switches the displayed
  chain when needed.
- Author residue numbers and PDB insertion-code suffixes are handled separately
  (for example `A:11` versus `A:11A`). Compact ranges never silently add
  unselected insertion-coded residues.
- Remove the redundant selection caption next to Focus / Isolate. Retain the
  responsive panel and subtle White/Black background controls from 0.1.4.

No added permissions or remote services. Local structure files remain on the device.

## Packages

- Chrome: `ProtPeek-0.1.5-chrome.zip`
- Firefox: `ProtPeek-0.1.5-firefox.zip`
- Firefox reviewer sources: `ProtPeek-0.1.5-sources.zip`

These are source-build packages; publishing to the Chrome/Firefox stores remains
a separate store-review process. Build with Node 24 and `npm ci`.
