// An R library of a default source (default.ts), as every R worker attaches it: read from its
// folder in the files the source reads of its repo.

import type { RLibrary } from '@microquant/contracts/runtime-worker';
import { rLibraryOfFiles } from '@microquant/r-bridge/library-files';

/** The R library in `folder` of `files`, a repo's files by path, which `where` names in its errors. */
export function rLibraryOf(files: ReadonlyMap<string, Uint8Array>, folder: string, where: string): RLibrary {
  const prefix = folder === '' ? '' : `${folder}/`;
  const own = new Map([...files].flatMap(([path, bytes]) => (path.startsWith(prefix) ? [[path.slice(prefix.length), bytes] as const] : [])));
  return rLibraryOfFiles(own, `${where}'s ${folder || 'top'}`);
}
