# Contributing

Issues and pull requests are welcome.

For bug reports, include the browser/version, steps to reproduce, expected behaviour, actual behaviour, and a public structure identifier or minimal safe fixture when possible. Do not post credentials, private structures, unpublished research data, or other sensitive material.

For security issues, use the private reporting route described in [SECURITY.md](./SECURITY.md).

## Development

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build:firefox
npm run build:chrome
npm run verify:build
```

Keep changes focused and add or update tests when behaviour changes.

ProtPeek is local-first: article scanning, local-file parsing, molecular processing, and rendering stay on the user's device. New remote requests, browser permissions, persistent storage, or dependencies should be clearly justified in the pull request.

## Coordinate regression tests

The default suite exercises selection, export and reimport on synthetic structures without network access. To run the additional integration tests, put the original, uncompressed mmCIF deposits in a separate directory and set `PROTPEEK_CIF_DIR` for the test process. From the project root on Linux or macOS you can use the following commands.

```sh
export PROTPEEK_CIF_DIR="$(mktemp -d)"
for id in 6CSE 5X2N 7YWY 1AON
do
  curl -fsSL "https://files.rcsb.org/download/$id.cif" -o "$PROTPEEK_CIF_DIR/$id.cif" || exit 1
done
npm test
```

The two ALA selections must yield 6 and 24 free-ligand atoms. The two 7YWY copies must retain different alpha-carbon coordinates. Check that 1AON A:525 identifies the observed proline and that A:525 plus B:523 survive a round trip in both chains. Deposits may be revised. Check the original coordinates and entity definitions before updating an expectation.
