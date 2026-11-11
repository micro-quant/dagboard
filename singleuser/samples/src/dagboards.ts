// The samples' dagboards, each a .dgb file in the default library's release (files.ts),
// which names the library's bricks by relative reference: `<library>.<module.path>`, their
// module path from the library's root. The app reads them as its brick ids,
// `_root.lib/<library>/<module.path>`.

import { readFileSync } from 'node:fs';
import { type BrickIds, defaultLibraryBrickIds, readDgb, writeDgb } from '@microquant/contracts/dgb';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import { releasedLibraries, releasedRLibraries } from '@microquant/pyodide-host/library';
import { dagboardFile, LIBRARY_FOLDER } from './files.ts';
import type { Sample } from './index.ts';

/** How the samples name the library's bricks, `<library>.<module.path>`, its R libraries' too, and the app's ids for them. */
export const SAMPLE_BRICKS: BrickIds = defaultLibraryBrickIds([...releasedLibraries(), ...releasedRLibraries()].map(({ name }) => name));

/** How samples name the bricks of `libraries`, `<library>.<module.path>`, and the app's ids for them, as for another copy of the library's samples. */
export const sampleBricks = (libraries: readonly string[]): BrickIds => defaultLibraryBrickIds(libraries);

/**
 * The sample's dagboard, in protojson, with the app's brick ids, from the samples in `folder`, whose
 * libraries `bricks` names. Throws when its file is another dagboard's, or names a brick that isn't
 * the library's.
 */
export function readDagboard(sample: Pick<Sample, 'id'>, folder = LIBRARY_FOLDER, bricks: BrickIds = SAMPLE_BRICKS): DagboardJson {
  const path = dagboardFile(sample, folder);
  const { title, dagboard, unresolved } = readDgb(readFileSync(path), bricks);
  if (title !== sample.id) {
    throw new Error(`${path} holds the dagboard ${JSON.stringify(title)}, not ${JSON.stringify(sample.id)}`);
  }
  if (unresolved.length > 0) {
    throw new Error(`${path} names ${unresolved.join(', ')}, which no library of the samples has: name a library's brick <library>.<module.path>`);
  }
  return dagboard;
}

/** The sample's dagboard's file's text, for `dagboard` in protojson with the app's brick ids. */
export const dagboardText = (sample: Pick<Sample, 'id'>, dagboard: DagboardJson): string => writeDgb({ title: sample.id, dagboard }, SAMPLE_BRICKS);
