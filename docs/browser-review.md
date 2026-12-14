# ProtPeek 0.1.19 browser review notes

## Rebuild

Extract the source archive in a clean folder and use Node.js 24 and npm. The release was built on Linux using Node.js 24.24.0 and npm 11.21.3. No credentials, account, environment secrets or publishing step are needed.

```sh
npm ci --ignore-scripts
npm run prepare
npm run zip:firefox
npm run zip:chrome
npm run verify:build
```

The packaged extensions are in `.output/`. The uncompressed files in `.output/firefox-mv3/` and `.output/chrome-mv3/` are the relevant outputs for file-by-file comparison. The source ZIP omits Android release binaries and its Gradle wrapper JAR. The full Git checkout is needed only for Git-based release automation. Browser builds do not depend on Android.

## Manual test

1. Open a public article PDF, then open the ProtPeek sidebar. For example, the PDF of [PMC9483110](https://pmc.ncbi.nlm.nih.gov/articles/PMC9483110/) includes 7QIW, 7QIX, 7QIY and 7QIZ. The PDF of [PMC13127576](https://pmc.ncbi.nlm.nih.gov/articles/PMC13127576/) includes 9YOP, 9YRG, 9YP9, 9YR7, 9YP4 and 9YRH. The article may cite additional structures.
2. Select a PDB ID to load its structure. Return to **Article** and drop a downloaded PDF there or choose **Open PDF**. Refresh to scan the active web page again.
3. To test offline, run the following command at the project root using Node.js 24. Open the generated file through **Open PDF**.

```sh
node --input-type=module -e "import { writeFileSync } from 'node:fs'; import { articleFixture } from './tests/fixtures/articlePdf.ts'; writeFileSync('test-article.pdf', articleFixture())"
```

The fixture contains six unique references across two pages, including a link-only 1CRN, a line-wrapped 7YWY, P04637-2, 1AON, 1GRL and AF-P04637-2-F1-model_v6. No URL in the fixture needs to be opened for identification.

## Code and permissions

- The panel controls tab lifetime in `src/entrypoints/sidepanel/main.ts`. Automatic document retrieval runs for the active tab only while the panel is open. The PDF URL comes from the tab API. No page-supplied link is accepted as a download target.
- The extension still uses HTTP and HTTPS host access for the active article. PDF hosts vary, so the extension CSP now permits HTTP(S) connections. `src/pdf/download.ts` requests the active document URL with no cookies or referrer and no redirects. A query string may include an access token. The request goes to the document host. The Firefox declaration covers this URL under `browsingActivity` and the requested structure identifiers under `searchTerms`.
- Local files stay on the device. Text extraction, link reading and identifier detection are local. ProtPeek has no analytics or collection backend. Structure providers are contacted only when a remote identifier is opened.
- All code is packaged. The pinned **pdfjs-dist** legacy module is loaded only for PDF scans. The worker comes from `node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs` unchanged. The build verification compares the bytes. `src/pdf/read.ts` passes the worker port and document bytes directly. No JavaScript actions, remote code, PDF viewer, external fonts or PDF link navigation are needed. The extension CSP allows scripts and workers only from the package. PDF.js and Mol* are third-party dependencies included in the lockfile.
- Automated checks run with `npm test`. The built-panel tests in `node scripts/check-browser-ui.mjs` run the PDF.js worker with stubbed browser APIs and a local test server. Set `PROTPEEK_PDF_FIXTURES` to a directory with `PMC9483110.pdf` and `PMC13127576.pdf` to add both full-document regression tests.
