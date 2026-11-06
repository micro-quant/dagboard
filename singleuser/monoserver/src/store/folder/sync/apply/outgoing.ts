// What a folder's sync writes to the folder and removes from it (apply.ts): which paths it writes,
// which files it finds already in place, the files a removal or a widget's new files leave behind,
// and the order it removes folders in.

import { compare } from '../../../../bundles/files.ts';
import type { FileState, FolderFile } from '../../handles.ts';
import type { Outcome, Remote } from '../state.ts';

/**
 * Whether the folder has a path's file in step but not where, or not as, the repo keeps it: a
 * snapshot whose results are kept elsewhere now, at `place()`, one it has in both places, or a
 * dagboard's file that names the library's bricks by an old name.
 */
export const misplaced = (remote: Remote | undefined, place: () => string): boolean =>
  remote !== undefined && (remote.stale || remote.other !== undefined || (remote.files === undefined && remote.file.path !== place()));

/** Whether the sync writes a path's file to the folder: the working copy's change, or a file in step that's misplaced. */
export const writesToFolder = (outcome: Outcome | undefined, isMisplaced: boolean): boolean =>
  outcome === 'push' || (isMisplaced && (outcome === 'none' || outcome === 'record' || outcome === 'pull'));

/** The state of the file the folder has at `target` already, with the content `hash` names, which the sync then doesn't write again. */
export const inPlace = (remote: Remote | undefined, target: string, hash: string): FileState | undefined =>
  remote?.file.path === target && remote.hash === hash && !remote.stale ? remote.blob : undefined;

/**
 * The files a removal takes from the folder: a file, or the files of a widget's folder that its
 * widget names, which the sync has read, so the folder's other files there stay.
 */
export const removedFiles = (remote: Remote): FolderFile[] =>
  remote.files === undefined ? [remote.file] : remote.files.filter(({ path }) => remote.contents!.has(path));

/**
 * The files of the widget the folder had at a path that the widget the sync writes there doesn't
 * name, as `files`, or the package file an earlier release kept it in: none where the folder has
 * none, or has this widget already (`inStep`).
 */
export const widgetFilesGone = (remote: Remote | undefined, inStep: boolean, files: ReadonlyMap<string, Uint8Array>): FolderFile[] =>
  remote === undefined || inStep ? []
    : remote.files === undefined ? [remote.file] : remote.files.filter((file) => remote.contents!.has(file.path) && !files.has(file.path));

/** Folders, those deepest in first, so a folder that held only emptied folders is empty by its turn. */
export const deepestFirst = (folders: Iterable<string>): string[] =>
  [...new Set(folders)].sort((a, b) => b.split('/').length - a.split('/').length || compare(a, b));
