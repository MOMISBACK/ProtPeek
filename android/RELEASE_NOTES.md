# ProtPeek Android 0.1.3 — theme contrast corrections

- Fix inherited search text colors and follow the system dark theme when the
  native bridge does not provide an explicit theme.
- Remove Reviewed labels from protein candidates and the selected protein.
- Remove middle-dot separators from viewer metadata and residue hover labels.
- Remove the duplicate bottom padding beneath the collapsed Customize view row.

# ProtPeek Android 0.1.2 — compact search design

- Prominent local-file opening action before recent structures on the initial screen.
- Compact UniProt input with a clear action and a collapsible organism filter.
- Readable protein and structure cards without middle-dot separators.
- Selected-protein query summary with Edit and Back to the cached candidate list.
- All/PDB/AlphaFold filters use existing results without additional API requests.
- Existing structure viewer, loading, customization and export controls retained.

# ProtPeek Android 0.1.1 — simplified UniProt search

- Compact UniProt-only candidate list with organism filtering and pagination.
- Fetch experimental PDB structures and AlphaFold DB models only after selecting
  a specific UniProt entry; separate the two sources in the results.
- Five-minute bounded memory caches avoid repeated lookups. A new search can
  replace a pending request, and Back restores the protein list and scroll.
- Reject mismatched AlphaFold models instead of substituting another fragment.

The signed 0.1.0 artifacts below predate these source changes.

# ProtPeek Android 0.1.0 — prototype

- Central protein/gene/organism and article-title/DOI/PMID search.
- Existing PDB and AlphaFold structures with explicit source identity and exact
  protein/primary-publication association checks.
- Approved GroEL icon and the latest minimal blue ProtPeek appearance.
- Real Mol* molecular rendering, local file opening, customization and native
  PNG/mmCIF saving and sharing.
- Automatic system light/dark appearance, bounded 32 MiB file transport, native
  document handling and local recent remote identifiers.

This is a prototype. Search providers may be unavailable or incomplete. Recent
items are not an offline structure library. GRO opens its first frame only.
PNG and mmCIF exports have different contents: images preserve appearance;
coordinate files do not preserve colors or camera. No new structure prediction
is computed. See android/README.md and the release metadata for build provenance
and validation details.
