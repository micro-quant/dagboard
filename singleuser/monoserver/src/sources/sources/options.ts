// The sources' options, and what their parts hand each other: a source open in the app, and what
// changed in the sources under the tab.

import type { BundleOrigin } from '@microquant/contracts/bundles';
import type { RuntimeDescriptor } from '@microquant/contracts/shared/runtime';
import type { PythonEnvironment } from '@microquant/pyodide-host/environment';
import type { REnvironment } from '@microquant/webr-host/environment';
import type { LibraryReleases } from '../../bundles/library-note.ts';
import type { RuntimeHosts } from '../../hosts/host.ts';
import type { ObjectChange, ObjectStore } from '../../store/object-store.ts';
import type { DefaultSources } from '../default.ts';
import type { SourceDriver } from '../driver.ts';
import type { WorkspacePyenv } from '../environment-differences.ts';

/** The object type dagboards are stored as. */
export const DAGBOARD = 'mq.dagboard.Dagboard';

/** What the browser workspace is called. */
export const BROWSER_TITLE = 'Workspace';

/** A source open in the app: the browser workspace, or one the user added. */
export interface OpenSource {
  readonly namespace: string;
  /** Whether it's the browser workspace, whose bricks the app names `_private/<name>`. */
  readonly browser: boolean;
  /** Whether it's a git library's commit that dagboards pin, `<repo>@<commit>`, which never changes (pinned.ts). */
  readonly pinned?: true;
  /** The source as a workspace's store, with its own bricks as FunctionInfo objects by name. */
  readonly store: ObjectStore;
  /** Whether its code came from outside the app (SourceDriver.untrusted). */
  readonly untrusted?: true;
  /** Where an untrusted source's code came from, as its connection says. */
  readonly origin?: BundleOrigin;
  /** The runtime hosts its bricks run in, when they're its own. */
  readonly hosts?: RuntimeHosts;
  /** The library its bricks are, as its `pyproject.toml` names it. */
  readonly library?: string;
}

/**
 * What changed in the sources under the tab: the sources themselves, which another tab added,
 * changed or removed, or an object of a source open here, which another tab saved or deleted, or
 * its folder's sync brought in, with the source's namespace.
 */
export type SourcesChange = { sources: true } | (ObjectChange & { namespace: string });

export interface SourcesOptions {
  /** The browser workspace's store, which keeps the sources the user adds too. */
  browser: ObjectStore;
  /** The drivers of the kinds the user may add. Default: none, so the browser workspace is the only source. */
  drivers?: readonly SourceDriver[];
  /**
   * The app's default sources, which every workspace has, listed after those the user added,
   * whose namespaces no source the user adds may take. Default: none.
   */
  defaults?: DefaultSources;
  /**
   * The libraries whose bricks the app names by their short ids, `<library>/<module.path>`, as any
   * source's: a dagboard reads with those ids, and is stored with their stored ids,
   * `_root.lib/<library>/<module.path>`, so the stores and the files keep the form they have.
   * Default: the libraries `defaults` hold, or none, so every dagboard reads as it's stored.
   */
  shortLibraries?: readonly string[];
  /**
   * The app's libraries' names: every dagboard may use their bricks, and no local source may take
   * their names.
   */
  libraries: () => string[];
  /** The browser workspace's library, as the user's settings name it. Default: `workspace`. */
  browserLibrary?: () => Promise<string>;
  /** The clock for when a source is added. */
  now?: () => Date;
  /** The app's version of the default library, which a dagboard built with an older one says. Default: none, so none does. */
  appLibrary?: () => string | undefined;
  /** The default library's releases, which that note names the bricks that changed from. Default: those the app ships. */
  libraryReleases?: LibraryReleases;
  /**
   * The managed Python environment, whose allow-list a source's library may declare packages from,
   * or undefined where the runtime's assets have none. Default: none, so none is refused.
   */
  environment?: () => Promise<PythonEnvironment | undefined>;
  /** The release of the managed Python environment the workspace runs on, which a source's is compared with. Default: the environment's. */
  workspaceRelease?: () => Promise<string | undefined>;
  /** The runtimes the app runs bricks in, whose packages a source's lock is compared with. Default: none, so each package it lists is missing. */
  runtimes?: () => readonly RuntimeDescriptor[];
  /**
   * The managed R environment, whose base and allow-list a source's R library may declare packages
   * from. Default: the webR host's, as the app is built with it.
   */
  rEnvironment?: () => Promise<Pick<REnvironment, 'base' | 'packages'>>;
  /**
   * The workspace's own pyenv.json, where its store declares its packages there, as workspace
   * format 4 does: a source's preview offers to add the packages its library declares and the
   * workspace's doesn't. Default: none, so none is offered.
   */
  workspacePyenv?: WorkspacePyenv;
}
