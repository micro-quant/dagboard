// What a sync compares at each path: what a file holds, each side's view of it, and the working copy's key of it.

import type { BundleSearchMetadata } from '@microquant/contracts/bundles';
import type { DagResults } from '@microquant/contracts/shared/dag';
import type { Dagboard } from '@microquant/contracts/shared/dagboard';
import type { Appearance, UserSettings } from '@microquant/contracts/shared/settings';
import type { WidgetPin } from '@microquant/contracts/widget-packages';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import { APPEARANCE, USER_SETTINGS, type BundlePart } from '../../../../bundles/format.ts';
import { SOURCES as SOURCES_KEY, type Sources } from '../../../../bundles/sources.ts';
import { DAGBOARD, SETTINGS_ID, SNAPSHOT } from '../../../../bundles/workspace.ts';
import { FUNCTION_INFO } from '../../../../registry/registry.ts';
import { widgetKey } from '../../../../widgets/installed.ts';
import type { ObjectKey, ObjectRecord } from '../../../driver.ts';
import type { FileState, FolderFile } from '../../handles.ts';

// What a file holds, as the working copy keeps it
export type Part =
  | { kind: 'dagboard'; id: string; dagboard: Dagboard; searchMetadata: BundleSearchMetadata | null }
  | { kind: 'snapshot'; id: string; snapshot: DagResults }
  | { kind: 'brick'; name: string; code: string }
  | { kind: 'user'; id: string; userSettings: UserSettings }
  | { kind: 'appearance'; id: string; appearance: Appearance }
  | { kind: 'data'; path: string; bytes: Uint8Array }
  | { kind: 'sources'; sources: Sources }
  | { kind: 'widget'; pkg: WidgetPackage; pin: WidgetPin; size: number; file: Uint8Array; ref?: string; own?: boolean };

// The working copy's side of a path
export interface Local {
  /** Its object's key: none for a data file. */
  key?: ObjectKey;
  record?: ObjectRecord;
  part(): Part;
  hash: string;
  /** Its object's mtime, in ms: none for a data file. */
  time?: number;
}

// The folder's side of a path
export interface Remote {
  file: FolderFile;
  blob: FileState;
  hash?: string;
  /** Its contents, once read, and what they hold. */
  bytes?: Uint8Array;
  part?: Part;
  /** A widget's folder's files, with `file` its widget.json, and a state of them all as `blob`. */
  files?: FolderFile[];
  /** The files a widget's folder or package file holds, by path, once read. */
  contents?: Map<string, Uint8Array>;
  skipped?: boolean;
  /** A snapshot's file in the other place a snapshot is kept, which goes. */
  other?: FolderFile;
  /** Whether it's a dagboard's file that names the library's bricks by an old name, which the sync rewrites. */
  stale?: boolean;
}

// The working copy's key of what a part holds: none for a data file, which is kept by its path
export function keyOfPart(part: Part): ObjectKey | undefined {
  switch (part.kind) {
    case 'dagboard':
      return { type: DAGBOARD, id: part.id };
    case 'snapshot':
      return { type: SNAPSHOT, id: part.id };
    case 'brick':
      return { type: FUNCTION_INFO, id: part.name };
    case 'user':
      return { type: USER_SETTINGS, id: part.id };
    case 'appearance':
      return { type: APPEARANCE, id: part.id };
    case 'sources':
      return { ...SOURCES_KEY };
    case 'widget':
      return widgetKey(part.pin.name);
    case 'data':
      return undefined;
  }
}

// What a sync does with a path: removeBoth removes it from the working copy, then from the folder
export type Outcome = 'none' | 'record' | 'forget' | 'push' | 'pull' | 'removeFolder' | 'removeLocal' | 'removeBoth' | 'conflict' | 'leave';

// The working copy's key for a part of format 1, which keeps the settings under SETTINGS_ID alone
export function format1Key(part: BundlePart): ObjectKey | undefined {
  switch (part.kind) {
    case 'dagboard':
      return { type: DAGBOARD, id: part.id };
    case 'snapshot':
      return { type: SNAPSHOT, id: part.id };
    case 'function':
      return /^_private\/[^/]+$/.test(part.id) ? { type: FUNCTION_INFO, id: part.id.slice('_private/'.length) } : undefined;
    case 'user':
      return part.id === SETTINGS_ID ? { type: USER_SETTINGS, id: part.id } : undefined;
    case 'appearance':
      return part.id === SETTINGS_ID ? { type: APPEARANCE, id: part.id } : undefined;
    case 'data':
      return undefined;
  }
}
