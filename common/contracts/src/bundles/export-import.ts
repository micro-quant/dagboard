// Exporting the workspace as a bundle, previewing what importing one would do, and importing it.

import type { DagResultsJson } from '../../shared/ts/dag_pb.ts';
import type { DagboardJson } from '../../shared/ts/dagboard_pb.ts';
import type { RuntimeDescriptorJson, RuntimeEnvironmentIdJson } from '../../shared/ts/runtime_pb.ts';
import type { BundleOrigin } from './outside-sources.ts';

export interface ExportBundleRequest {
  /** The dagboards to export, with the temporary bricks and snapshots they use. Default: the whole workspace. */
  dagboards?: string[];
  /**
   * The whole workspace as a repo to share: the files git commits, so without the
   * snapshots it ignores, under one folder named after the workspace's library, so that the zip
   * unzips into a working tree. Not with `dagboards`.
   */
  share?: boolean;
}

export interface PreviewBundleRequest {
  bundle: Uint8Array;
}

/** What import does with an id that already exists: replace what's there, or keep it and skip the bundle's. */
export type BundleConflicts = 'replace' | 'skip';

export interface ImportBundleRequest {
  bundle: Uint8Array;
  conflicts: BundleConflicts;
  /**
   * Reads the bundle for its untrusted preview: nothing is written, no brick's code runs,
   * and the answer's `untrusted` holds what the preview shows. Default: false, the import writes.
   */
  untrusted?: boolean;
  /**
   * The name of the file a bundle from outside the app came from, once the user trusts it: the
   * import records it as the source of each dagboard it writes, with the hashes of the bricks
   * each uses (DagboardSource). Left out for what's trusted as it is, a backup the user exported
   * from this app and the app's own samples: then the dagboards written keep the sources a backup
   * records, or have none. A source the user added is its BundleOrigin, which the import
   * also records with the commit or the hashes of the files it pins (SourceRead).
   */
  source?: string | BundleOrigin;
}

/**
 * A dagboard's search metadata, as the object store keeps it (`mq.object_store.SearchMetadata`,
 * which is enterprise): its description and icon in `singleValue`, and its tags in `multiValue`.
 * A dagboard's title is its id.
 */
export type BundleSearchMetadata = {
  singleValue: Record<string, string>;
  multiValue: Record<string, { items: string[] }>;
};

/** What importing a bundle would do, read without writing anything. */
export interface BundlePreview {
  /** The bundle's format version: 1 for one with a manifest, 2 for the workspace's repo layout. */
  formatVersion: number;
  /** Whether this app reads that version. When it doesn't, the lists are empty and import refuses the bundle. */
  readable: boolean;
  /** The edition and build that wrote the bundle, such as `single-user`. Format 2 names no build, so it's empty. */
  edition: string;
  build: string;
  /**
   * Whether the bundle says it's a backup of a whole workspace that this app exported: the repo
   * layout, from the single-user edition, whose lock says `backup`, which only Export workspace
   * writes. It then imports as it is. Any other bundle is from outside, and opens untrusted, in a
   * read-only preview, until the user trusts it. The bundle says so itself, so it's a
   * convenience for the user's own backups rather than a proof of where one came from.
   */
  backup: boolean;
  /** The runtime lock: each runtime the bundle's bricks and dagboards use, with its language, version and packages. */
  runtimes: RuntimeDescriptorJson[];
  dagboards: { id: string; searchMetadata: BundleSearchMetadata | null; snapshot: boolean; exists: boolean }[];
  /** The temporary bricks, `_private/<name>`. Library bricks aren't copied. */
  functions: { id: string; exists: boolean }[];
  /** The `data/` files, by path in `data/`. */
  data: { path: string; exists: boolean }[];
  /**
   * The settings, in type order: the user's settings, `mq.settings.UserSettings`, and the
   * appearance, `mq.settings.Appearance`, each with the id it's kept under. Only a whole-workspace
   * export holds them.
   */
  settings: { type: string; id: string; exists: boolean }[];
  /**
   * The outside widget packages it carries, by name, only when it carries any: each
   * pinned by its lock and checked against its pin. `exists` when a package of its name is
   * installed, and `refused` when it can't be installed, since another widget has its widget's type.
   */
  widgets?: BundleWidget[];
  /** The runtimes the bundle uses that this app doesn't have. Their bricks fail to run until it does. */
  missingRuntimes: RuntimeEnvironmentIdJson[];
  /** The bricks the bundle's dagboards use that neither the bundle nor this app has. */
  missingBricks: string[];
}

/**
 * A widget a bundle carries, as a preview shows it: its readable files in `widgets/<type>/`,
 * or the package file an earlier export kept in `.dagboard/widgets/`.
 */
export interface BundleWidget {
  name: string;
  version: string;
  /** The SHA-256 of the package file the app installs, packed from its files or as an earlier export kept it, in lower-case hex. */
  sha256: string;
  /** Its manifest's SPDX licence and source repository. */
  license: string;
  repository: string;
  kind: 'input' | 'visualization';
  /** Its widget's type, which the selectors and the dagboards name it by. */
  subType: string;
  exists: boolean;
  /** Why it can't be installed, when it can't: a built-in widget or another package has its widget's type. */
  refused?: string;
}

/** Ids, by kind. */
export interface BundleIds {
  dagboards: string[];
  functions: string[];
  data: string[];
  /** The settings, by type. */
  settings: string[];
  /** The outside widget packages, by name, only for a bundle that carries any. */
  widgets?: string[];
}

/**
 * What an import wrote. A dagboard's snapshot comes and goes with it. An untrusted import writes
 * nothing: its `imported` and `skipped` say what trusting the bundle would do.
 */
export interface BundleImport {
  imported: BundleIds;
  /** The ids that already existed, when the import skipped them. */
  skipped: BundleIds;
  missingRuntimes: RuntimeEnvironmentIdJson[];
  missingBricks: string[];
  /** Only for an untrusted import: what its preview shows. */
  untrusted?: UntrustedBundle;
}

/** A bundle from outside the app as its untrusted preview shows it, read without running any of its code. */
export interface UntrustedBundle {
  /** Its dagboards, in id order, each with its last results when the bundle has them, naming the app's library bricks as `libraryBricks` does. */
  dagboards: { id: string; dagboard: DagboardJson; searchMetadata: BundleSearchMetadata | null; snapshot: DagResultsJson | null }[];
  /**
   * The files the user reviews before trusting it, as the workspace's repo layout keeps them,
   * in path order: each temporary brick's `<library>/<module/path>.py`, its code, each
   * dagboard's `dagboards/<title>.dgb`, and each widget's files in `widgets/<type>/`, its
   * widget.json and the script and stylesheet the frame runs, and the modules of the git
   * libraries' commits it carries, `<repo>@<commit>/<path>`. A repo's are its own files' text.
   */
  files: UntrustedFile[];
  /**
   * The app's library bricks its dagboards use, which come with the app, by the ids the app gives
   * them, as its dagboards name them too: `<library>/<module.path>` for a default source's
   * library, and `_root.lib/<library>/<module.path>` for any other.
   */
  libraryBricks: string[];
  /**
   * The outside widget packages it carries, only when it carries any, which trusting it
   * installs: each runs in its sandboxed frame, with no network.
   */
  widgets?: BundleWidget[];
}

/**
 * A file of a bundle from outside, with what it holds: a brick, by its id `_private/<name>`, a
 * dagboard, by its id, one of a widget's files, by the widget's package name, or a module of a git
 * library's commit the bundle carries, `<repo>@<commit>/<path>`, as a brick, by `<repo>@<commit>`.
 */
export interface UntrustedFile {
  path: string;
  kind: 'brick' | 'dagboard' | 'widget';
  id: string;
  text: string;
}
