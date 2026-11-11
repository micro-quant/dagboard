// Fetches the source archives of the libraries' releases that the app's default-sources.json pins
// into the cache at the repo's root (build/library.ts), so the builds and the tests that read the
// libraries find them, offline from then on. It makes no request for an entry built from the tree,
// or for an archive the cache already holds.
//   npm run fetch:libraries
// The hosts' build:assets run it first, as does the Vitest config of each package whose tests
// read the libraries, as its global setup, before a test file imports a module that reads them as
// it loads.

import { pathToFileURL } from 'node:url';
import { fetchDefaultSources } from './library.ts';

/** Fetches what default-sources.json pins and the cache lacks: Vitest's global setup. */
export default async function fetchLibraries(): Promise<void> {
  await fetchDefaultSources();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await fetchLibraries();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
