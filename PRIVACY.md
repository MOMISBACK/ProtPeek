# ProtPeek privacy policy

Last updated: 14 December 2026

ProtPeek does not operate a backend and does not include analytics, advertising, telemetry, user accounts, or profiling.

The browser 0.1.19 and Zotero 0.1.12 changes described here are in preparation. Check your installed version to see which features apply.

## Android prototype

In Android 0.1.0, submitting a search can send your query to UniProt (`rest.uniprot.org`), RCSB (`search.rcsb.org`, `data.rcsb.org`), Europe PMC (`www.ebi.ac.uk`) or AlphaFold DB (`alphafold.ebi.ac.uk`), depending on the search. A protein name can also be sent to Europe PMC as an article title. Any organism filter applies to UniProt searches by name. In the 0.1.1 source version, search goes to UniProt alone. Selecting a protein then requests structures from RCSB and AlphaFold DB. Opening a remote structure contacts the RCSB or AlphaFold file endpoints described below. Requests go directly to the providers.

Local structure files are read on the device through Android's document picker or an explicit Open with/Share action. They are not uploaded. Native PNG/mmCIF exports are written to a chosen document location or temporarily cached for the Android share sheet, which grants the selected recipient access to that file. Temporary shared files are cleaned up by the app.

Recent remote identifiers, titles and display preferences are stored locally in the app's WebView storage. Recent items do not imply an offline copy of the structure. The app has no account, advertising or analytics service. Opening external source links uses another app/browser at the user's request.

## Zotero desktop plugin

The Zotero prototype reads the selected paper's local attachment and limited reference metadata to detect identifiers on the computer. It does not upload document text, annotations, library records, or local structure files, and does not modify references or annotations.

For local HTML snapshots, version 0.1.12 also reads link destinations from the first 4 MiB without following them. Zotero continues to extract PDF text locally from all pages. ProtPeek rejoins identifiers split across lines in memory. The browser extension's PDF download and page limits do not apply to Zotero.

The Zotero viewer saves its white or black background choice in a namespaced local Zotero preference. This contains no article text or structure history. Native PNG and mmCIF exports open Zotero's Save As dialog. The host validates the requested format and filename and writes only to the location the user chooses. The viewer has no general filesystem browsing or arbitrary file-reading API.

Remote structures are fetched only after an explicit Open action, using the same providers described below. Zotero may independently contact `raw.githubusercontent.com` to check the plugin's update metadata. This prototype's update feed is empty and updates are manual. Update checks do not include paper content or library records. Zotero's own synchronization and other networking remain separate from ProtPeek.

## Browser extension

### Article scanning

While the panel is open, ProtPeek scans the active tab in that browser window for PDB, UniProt and AlphaFold identifiers. For HTML pages it examines text, links, metadata, structured data and the page URL locally. It can rescan when the page or active tab changes. Reading a link for an identifier does not open it. ProtPeek does not upload page text or article content.

### PDF scanning in browser version 0.1.19

**Online PDFs.** While the panel is open, ProtPeek can automatically make a new GET request to the active tab's HTTP or HTTPS address. This happens when it detects a PDF, or when the address looks like a PDF and the page scan returns no identifiers. The document host may therefore see a second request even if the PDF is already open. Earlier browser versions did not make this PDF request. Closing the panel cancels an ongoing scan. ProtPeek makes no PDF requests while the panel is closed.

ProtPeek removes the URL fragment (such as `#page=5`) and keeps the path and query string, **including any access tokens already in the URL**. The host can receive these values, your IP address and normal request headers. HTTP does not encrypt this traffic. ProtPeek omits cookies, browser login credentials and the referrer, bypasses the browser cache and refuses redirects. It rejects URLs containing a username or password and does not fetch `file:` or `blob:` URLs.

**Local PDFs.** Use **Open PDF** or drag and drop a file onto the **Article** tab. Scanning a local file makes no network request. This option also works with a copy you downloaded after signing in to a publisher's website.

For both sources, a bundled PDF.js worker extracts text and link destinations on your device. ProtPeek does not follow PDF links, run embedded actions or upload the document, extracted text or link destinations. Scanning is limited to 32 MiB and 250 pages per PDF. The panel keeps the current scan results and, for local PDFs, the displayed filename in memory. ProtPeek does not save a copy of the PDF or a history of document URLs.

### Local structure files

Local `.pdb`, `.cif`, `.mmcif`, `.gro`, and `.bcif` files are read and rendered locally. ProtPeek does not upload or create a cloud copy of them.

Exporting a structure or PNG is also performed locally before the browser saves the generated file.

### Remote structures

Scanning alone does not send detected identifiers to a structure provider. When you explicitly open an identifier, ProtPeek requests the structure from the corresponding service.

| Request | Service |
| --- | --- |
| PDB structure | `models.rcsb.org` or `files.rcsb.org` |
| UniProt / AlphaFold model | `alphafold.ebi.ac.uk` |

ProtPeek sends the requested identifier as part of the provider request. As with ordinary web traffic, the provider may receive technical information such as your IP address, request time, user agent, and transport headers. Those services apply their own privacy policies.

## Storage

From browser version 0.1.18, scan results stay in the open panel's memory. Session storage holds a pending structure identifier selected from the context menu, keyed by browser window. Earlier versions could also temporarily store detected identifiers, the source tab ID and a scan error.

This storage is session-scoped and is not used as a persistent history. The white or black viewer background preference is saved in browser local storage on this device. It contains no article text or structure history and is not synced or transmitted. Structure data and other viewer state remain in memory while needed.

To schedule an optional review invitation, the browser extension also stores the date of first successful use, the most recent active day, a counter capped at five active days, the number of invitations shown, a reminder date, and the dismissal preference locally on this device. These values are not synced or transmitted and contain no file names, structure identifiers, page URLs, or article content. Choosing “Don’t ask again” or opening the store review page stops further invitations. Opening the review page is an explicit user action and is subject to the store’s own privacy policy.

ProtPeek does not store browsing history, cookies, account credentials, analytics identifiers, or advertising identifiers.

## Browser permissions

ProtPeek uses the following browser permissions.

- HTTP/HTTPS page access lets ProtPeek inspect the active article and request its PDF.
- `scripting` runs the article scanner.
- `contextMenus` adds **View in ProtPeek** for a selected identifier.
- `storage` supports session communication, the local background preference and review invitations.
- Chromium uses `sidePanel` to display ProtPeek.

Browser version 0.1.19 keeps the existing host and API permissions. Its extension content security policy broadens `connect-src` from the structure providers to `'self' https: http:` because publishers host PDFs on many domains. The policy permits connections to any HTTP or HTTPS host. The PDF code limits requests to the active tab's own URL, which it obtains from the browser and rechecks before downloading. Structure downloads still use the services listed above. Scripts and workers must come from the extension itself.

Starting with 0.1.19, ProtPeek declares `browsingActivity` in Firefox because retrieving the active PDF requests its URL again from the original host. ProtPeek does not send your browsing history to a separate service.

Firefox describes user-entered or selected structure identifiers under its `searchTerms` data category because those identifiers can be sent to the selected structure provider. ProtPeek does not use them for analytics or profiling.

## External community link

The optional **Join Android Beta** link opens the ProtPeek Google Group in your
browser. ProtPeek does not append article text, structure identifiers or account
details to this fixed link. Visiting the group and choosing to participate are
handled by Google under its own policies and your Google account settings.
The link does not cause a network request until you choose to open it.

## Data sharing and sale

ProtPeek does not sell personal data or share it with advertisers or analytics providers. Document hosts, search services and structure providers receive the requests described above.

The source code is public at <https://github.com/MOMISBACK/ProtPeek>.
