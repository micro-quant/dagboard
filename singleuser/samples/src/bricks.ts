// The library bricks the samples name, and those that the libraries' files don't describe:
// test/pyodide/ fails on them, against the files the default sources' repos keep, which the
// snapshots compute on, so that a sample whose bricks are missing fails by name before its snapshot does.

import type { JsonValue } from '@bufbuild/protobuf';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import { isStoredLibraryBrick, storedLibraryBrickId } from '@microquant/contracts/sources';
import type { BrickIds } from '@microquant/contracts/dgb';
import { readDagboard, SAMPLE_BRICKS } from './dagboards.ts';
import { LIBRARY_FOLDER } from './files.ts';
import { SAMPLES, type Sample } from './index.ts';

export { sampleBricks } from './dagboards.ts';

/** The library bricks a dagboard's nodes name, as `_root.lib/<library>/<path>`, sorted. */
export function libraryBricks(dagboard: DagboardJson | JsonValue): string[] {
  const bricks = new Set<string>();
  const walk = (value: JsonValue) => {
    if (Array.isArray(value)) {
      value.forEach(walk);
    } else if (value !== null && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) {
        if (key === 'functionId' && typeof item === 'string' && isStoredLibraryBrick(item)) {
          bricks.add(item);
        }
        walk(item);
      }
    }
  };
  walk(dagboard as JsonValue);
  return [...bricks].sort();
}

/** A library's file, as bridge-core writes it: its name, and its bricks by module path. */
export interface DescribedLibrary {
  name: string;
  bricks: { path: string }[];
}

/**
 * The library bricks that the samples name, from their dagboards in `library`, whose libraries
 * `bricks` names, and `libraries`, the libraries' files, don't describe, one line each: none when
 * every sample's bricks are listed.
 */
export function missingBricks(libraries: readonly DescribedLibrary[], samples: Sample[] = SAMPLES, library = LIBRARY_FOLDER, bricks: BrickIds = SAMPLE_BRICKS): string[] {
  const described = new Set(libraries.flatMap(({ name, bricks: own }) => own.map(({ path }) => storedLibraryBrickId({ library: name, path }))));
  return samples.flatMap((sample) => libraryBricks(readDagboard(sample, library, bricks))
    .filter((brick) => !described.has(brick))
    .map((brick) => `"${sample.id}" names ${brick}, which the libraries' files don't describe`));
}
