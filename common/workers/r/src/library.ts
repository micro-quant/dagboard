// An R library of bricks: an R package, such as rexamples in userlibs/examples/r, whose bricks are
// files under inst/bricks/, each defining handle() with roxygen tags, and whose package code in R/
// they call. A host attaches the package code once per worker (RBridge.attachLibrary) and runs a
// brick's code as a temporary brick's. The app lists the bricks from the library's file, which
// libraryFile() writes when the app is built, so no webR loads to list them.

import type { JsonObject } from '@bufbuild/protobuf';
import type { RLibrary } from '@microquant/contracts/runtime-worker';
import { describeBrick } from './roxygen.ts';

export { describeBrick, parseType, splitType, UnreadableBrick } from './roxygen.ts';

/**
 * An R library, as its folder holds it and a host loads it, which a worker gets with Start in
 * this shape too (@microquant/contracts/runtime-worker).
 */
export type { RLibrary };

/**
 * The library's file, as the monoserver reads a library's (registry/library.ts): its name, package,
 * distribution and version, its language, `r`, and each brick's FunctionInfo in protojson, its
 * metadata from describeBrick() and its code. Throws, naming the brick, where one can't be read.
 */
export function libraryFile(library: RLibrary): JsonObject {
  return {
    bricks: library.bricks.map(({ path, code }) => {
      let metadata: JsonObject;
      try {
        metadata = describeBrick(code);
      } catch (err) {
        throw new Error(`${library.name}'s brick ${path}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
      }
      return { info: { code, metadata }, path };
    }),
    distribution: library.name,
    language: 'r',
    name: library.name,
    package: library.name,
    version: library.version,
  };
}
