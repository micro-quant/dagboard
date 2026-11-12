// Fetches the libraries' pinned releases, as build/fetch-libraries.ts does, and describes each
// Python library of the default library's release that its repo doesn't describe, into the cache at
// the repo's root (build/library.ts, describeLibraries), so the tests that serve the default
// sources' repos find each description there, rather than install a library's requirements while a
// test waits. The Vitest config of each package whose tests run the default sources on Pyodide
// runs it, as its global setup.
//   node --experimental-strip-types singleuser/workers/pyodide-host/build/describe-libraries.ts

import { pathToFileURL } from 'node:url';
import { defaultSourceRepos, fetchDefaultSources } from './library.ts';

/** Fetches what default-sources.json pins and the cache lacks, and describes what its repos don't: Vitest's global setup. */
export default async function describeLibraries(): Promise<void> {
  await fetchDefaultSources();
  defaultSourceRepos();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await describeLibraries();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
