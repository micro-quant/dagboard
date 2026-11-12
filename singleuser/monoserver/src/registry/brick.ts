// The bricks' types: a library's brick, as the app's build lists it, a brick as its runtime runs
// it, and what the registry asks of the sources the user added and of the runtimes.

import type { ExtractTmpFnMetadataRequest, FunctionInfo, FunctionMetadata } from '@microquant/contracts/shared/faasd';
import type { RuntimeEnvironmentId } from '@microquant/contracts/shared/runtime';
import type { RuntimeHosts } from '../hosts/host.ts';
import type { Sources } from '../sources/sources.ts';
import type { BrickImports } from './imports.ts';

/** A brick of a library, from the library's precomputed metadata. */
export interface LibraryBrick {
  /** The library's name in the app, such as `brickutils`, which its bricks' ids and names start with. */
  library: string;
  /** The package its runtime imports the brick from, such as `brickutils`. */
  package: string;
  /** The module's path in the package, such as `txt.uppercase`. */
  path: string;
  /** Its metadata, with its runtime id, and its code. */
  info: FunctionInfo;
  /** The library's version, such as `0.1.0`, which a workspace's lock pins. */
  version?: string;
}

/** Bricks of the app's libraries whose list changes, as the default sources' do as the workspace moves them: bricks() gives them now. */
export interface LiveLibraryBricks {
  bricks(): readonly LibraryBrick[];
}

/** The bricks of the app's libraries: a list, or one that changes. */
export type LibraryBricks = readonly LibraryBrick[] | LiveLibraryBricks;

/** The bricks `library` has now. */
export const libraryBricksOf = (library: LibraryBricks | undefined): readonly LibraryBrick[] =>
  library === undefined ? [] : Array.isArray(library) ? library : (library as LiveLibraryBricks).bricks();

/** The data files a brick reads, from its source's store. */
export interface DataFiles {
  dataPaths(): Promise<string[]>;
  dataFile(path: string): Promise<Uint8Array | undefined>;
}

/**
 * A brick as its runtime runs it: a library brick by its package and module path, a temporary one
 * by its code, with the data files of its source when that isn't the browser workspace,
 * and the runtime hosts of its own that an untrusted source's bricks run in.
 */
export type Brick =
  | { kind: 'library'; package: string; path: string; info: FunctionInfo }
  | { kind: 'temporary'; info: FunctionInfo; data?: DataFiles; hosts?: RuntimeHosts; imports?: BrickImports };

/** What the registry asks of the sources the user added. */
export type SourceBricks = Pick<Sources, 'ofBrick' | 'readable' | 'brickId' | 'checkWritable'> & Partial<Pick<Sources, 'brickImports'>>;

/** Reads a temporary brick's metadata from its code: what a runtime's ExtractTmpFnMetadata answers. */
export interface MetadataExtractor {
  /** Rejects with a RpcError for code the runtime can't read, or a runtime it doesn't host. */
  extractMetadata(runtime: RuntimeEnvironmentId, request: ExtractTmpFnMetadataRequest): Promise<FunctionMetadata>;
}
