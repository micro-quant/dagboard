// What a folder's sync records on the device of the files it leaves in step (apply.ts), which the
// next sync compares both sides with.

import type { Put } from '../../../driver.ts';
import type { SyncedFile } from '../../device.ts';
import type { FileState } from '../../handles.ts';
import type { Outcome } from '../state.ts';

/**
 * Whether a file is as the last sync recorded it, `last`, by its time and size: then it holds what
 * the record's hash says, without being read again.
 */
export const unchangedSince = (last: SyncedFile | undefined, blob: FileState): last is SyncedFile =>
  last !== undefined && last.lastModified === blob.lastModified && last.size === blob.size;

/**
 * Whether a path found in step is recorded again: one the plan says to record, as the last sync
 * didn't leave it, or one whose object in the working copy is another now, as `state` has it.
 */
export const recordsInStep = (outcome: Outcome, base: SyncedFile | undefined, state: SyncedFile): boolean =>
  outcome === 'record' || base?.object !== state.object;

/** The hash of the object each put saves, by the path it brings in: the object the path's state records. */
export const objectsByPath = (puts: readonly (Put & { path?: string })[]): Map<string, string> =>
  new Map(puts.filter(({ path }) => path !== undefined).map(({ record, path }) => [path!, record.metadata.hash]));
