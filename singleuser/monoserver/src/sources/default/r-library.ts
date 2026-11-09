// An R library of a default source (default.ts), as every R worker attaches it: read from its
// folder in the source's archive.

import type { RLibrary } from '@microquant/contracts/runtime-worker';
import type { DefaultSourcePin } from '@microquant/contracts/sources';
import { rLibraryOfFiles } from '@microquant/r-bridge/library-files';
import type { LibraryBrick } from '../../registry/registry.ts';
import { libraryFilePath } from './archive.ts';
import { DESCRIPTION } from './folders.ts';

// The R library `name` from its folder in `pin`'s archive, whose `files` hold it, once it holds
// each brick its library file lists, `listed`
export function rLibraryOf(pin: DefaultSourcePin, name: string, folder: string | undefined, files: Map<string, Uint8Array>, listed: readonly LibraryBrick[]): RLibrary {
  const archive = `${pin.url}, the archive of ${pin.repo} at ${pin.ref},`;
  if (folder === undefined) {
    throw new Error(`${archive} has no folder whose ${DESCRIPTION} names the R library ${name}, so it has no code of it`);
  }
  const prefix = folder === '' ? '' : `${folder}/`;
  const own = new Map([...files].flatMap(([path, bytes]) => (path.startsWith(prefix) ? [[path.slice(prefix.length), bytes] as const] : [])));
  const library = rLibraryOfFiles(own, `${pin.url}'s ${folder || 'top'}`);
  const held = new Set(library.bricks.map(({ path }) => path));
  const missing = listed.filter(({ path }) => !held.has(path)).map(({ path }) => path);
  if (missing.length > 0) {
    throw new Error(`${archive} has no code of the R library ${name}'s bricks ${missing.join(', ')} in ${folder || 'its top'}, which its ${libraryFilePath(name)} lists`);
  }
  return library;
}
