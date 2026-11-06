// What a format 1 bundle holds, as the app reads and writes it: the header every format version
// keeps, the dagboards with their snapshots, the temporary bricks, the data files and the
// settings, and each of the bundle's files as one part.

import type { BundleSearchMetadata } from '@microquant/contracts/bundles';
import type { DagResults } from '@microquant/contracts/shared/dag';
import type { Dagboard } from '@microquant/contracts/shared/dagboard';
import type { FunctionInfo } from '@microquant/contracts/shared/faasd';
import type { RuntimeDescriptor } from '@microquant/contracts/shared/runtime';
import type { Appearance, UserSettings } from '@microquant/contracts/shared/settings';

/** What every format version keeps in its manifest. */
export interface BundleHeader {
  formatVersion: number;
  edition: string;
  /** The build that wrote the bundle. */
  build: string;
}

export interface BundleDagboard {
  id: string;
  dagboard: Dagboard;
  /** What listings show of it: its description, icon and tags. Its title is its id. */
  searchMetadata: BundleSearchMetadata | null;
  /** The results it last computed, for an instant first render. */
  snapshot?: DagResults;
}

/** A temporary brick, `_private/<name>`, with its code and metadata. */
export interface BundleFunction {
  id: string;
  info: FunctionInfo;
}

export interface BundleData {
  /** Its path in `data/`. */
  path: string;
  bytes: Uint8Array;
}

/** The settings a bundle can hold, at most one of each, with the id each is kept under. */
export interface BundleSettings {
  /** The user's settings. */
  user?: { id: string; userSettings: UserSettings };
  /** The app's look. */
  appearance?: { id: string; appearance: Appearance };
}

export interface Bundle extends BundleHeader {
  /** The runtime lock: each runtime the bricks and dagboards use. */
  runtimes: RuntimeDescriptor[];
  dagboards: BundleDagboard[];
  functions: BundleFunction[];
  data: BundleData[];
  settings: BundleSettings;
}

/**
 * What a bundle is written from: the format version is this one's, the edition single-user unless
 * named, and no settings unless given.
 */
export type BundleContents = Omit<Bundle, 'formatVersion' | 'edition' | 'settings'> & { edition?: string; settings?: BundleSettings };

/** One of a bundle's files, as what it holds: a dagboard, a snapshot, a brick, a setting or a data file. */
export type BundlePart =
  | { kind: 'dagboard'; id: string; dagboard: Dagboard }
  | { kind: 'snapshot'; id: string; snapshot: DagResults }
  | { kind: 'function'; id: string; info: FunctionInfo }
  | { kind: 'user'; id: string; userSettings: UserSettings }
  | { kind: 'appearance'; id: string; appearance: Appearance }
  | { kind: 'data'; path: string; bytes: Uint8Array };
