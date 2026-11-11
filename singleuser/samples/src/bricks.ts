// The library bricks the samples name, and those that a build of the Pyodide host's assets
// doesn't describe: the app's release build fails on them, and so does test/pyodide/ on the assets
// it computes the samples on, so that no release ships a sample whose bricks are missing.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { JsonValue } from '@bufbuild/protobuf';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import { isStoredLibraryBrick, storedLibraryBrickId } from '@microquant/contracts/sources';
import type { BrickIds } from '@microquant/contracts/dgb';
import { readDagboard, SAMPLE_BRICKS } from './dagboards.ts';

export { sampleBricks } from './dagboards.ts';
import { LIBRARY_FOLDER } from './files.ts';
import { SAMPLES, type Sample } from './index.ts';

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

// The bricks of the libraries in `folder`, an assets' libraries/: its index.json, and a file for each
const describedBricks = (folder: string): Set<string> =>
  new Set((JSON.parse(readFileSync(join(folder, 'index.json'), 'utf8')) as string[]).flatMap((name) => {
    const file = JSON.parse(readFileSync(join(folder, `${name}.json`), 'utf8')) as { bricks: { path: string }[] };
    return file.bricks.map((brick) => storedLibraryBrickId({ library: name, path: brick.path }));
  }));

/**
 * The library bricks that the samples name, from their dagboards in `library`, whose libraries
 * `bricks` names, and the libraries in `folder`, an assets' libraries/, don't describe, one line
 * each: none when every sample can compute on those assets.
 */
export function missingBricks(folder: string, samples: Sample[] = SAMPLES, library = LIBRARY_FOLDER, bricks: BrickIds = SAMPLE_BRICKS): string[] {
  const described = describedBricks(folder);
  return samples.flatMap((sample) => libraryBricks(readDagboard(sample, library, bricks))
    .filter((brick) => !described.has(brick))
    .map((brick) => `"${sample.id}" names ${brick}, which the libraries in ${folder} don't describe`));
}
