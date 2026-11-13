// What a folder's sync brings into the working copy (apply.ts): the paths its plan takes from the
// folder or removes, the widget types and packages those paths may claim, the save each file
// becomes, and what that commit deletes.

import { create } from '@bufbuild/protobuf';
import { widgetCatalog } from '@microquant/contracts/ai';
import { DagResultsSchema } from '@microquant/contracts/shared/dag';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { FunctionInfoSchema, type FunctionMetadata } from '@microquant/contracts/shared/faasd';
import { AppearanceSchema, UserSettingsSchema } from '@microquant/contracts/shared/settings';
import { widgetFolder } from '@microquant/contracts/widget-packages';
import { invalid } from '../../../../bundles/files.ts';
import { APPEARANCE, USER_SETTINGS } from '../../../../bundles/format.ts';
import { SOURCES, sourcesObject } from '../../../../bundles/sources.ts';
import { DAGBOARD, packAny, SNAPSHOT, stored, withDeviceSettings, withLibrary } from '../../../../bundles/workspace.ts';
import { FUNCTION_INFO } from '../../../../registry/registry.ts';
import { widgetKey, widgetObject } from '../../../../widgets/installed.ts';
import type { DataFile, ObjectKey, Put } from '../../../driver.ts';
import type { SaveRequest } from '../../../object-store.ts';
import type { Local, Outcome, Part, Remote, SyncOptions } from '../state.ts';

/** The paths a plan takes from the folder, and those it removes from the working copy, in the plan's order. */
export function incomingOf(plan: ReadonlyMap<string, Outcome>): { pulls: string[]; removals: string[] } {
  const pulls: string[] = [];
  const removals: string[] = [];
  plan.forEach((outcome, path) => {
    if (outcome === 'pull') {
      pulls.push(path);
    } else if (outcome === 'removeLocal' || outcome === 'removeBoth') {
      removals.push(path);
    }
  });
  return { pulls, removals };
}

/** The widget types taken, each by its package's name, and those packages' types, by name. */
interface WidgetsKept {
  types: Map<string, string>;
  names: Map<string, string>;
}

/**
 * The widget types a built-in widget, by '', or a package that stays in the working copy has, by
 * its name, and those packages' types, by name: those that `changing` don't bring in or delete.
 */
export function widgetsKept(locals: ReadonlyMap<string, Local>, changing: string[]): WidgetsKept {
  const types = new Map<string, string>(widgetCatalog.map(({ subType }) => [subType, '']));
  const names = new Map<string, string>();
  for (const [path, local] of locals) {
    const part = local.part();
    if (part.kind === 'widget' && !changing.includes(path)) {
      types.set(part.pkg.manifest.widget.subType, part.pin.name);
      names.set(part.pin.name, part.pkg.manifest.widget.subType);
    }
  }
  return { types, names };
}

/**
 * Takes the type and the package's name of the widget the folder brings in at `path`, or refuses it
 * while its type is a built-in widget's or another package's, or its name another type's: then it
 * waits, skipped, until that one is gone.
 */
export function claimWidget(path: string, part: Part & { kind: 'widget' }, kept: WidgetsKept): void {
  const { pin: { name }, pkg: { manifest: { widget: { subType } } } } = part;
  const { types, names } = kept;
  const owner = types.get(subType);
  if (owner !== undefined && owner !== name) {
    throw invalid(`${path}: its widget's type, ${subType}, is ${owner === '' ? "a built-in widget's" : `${owner}'s, which is installed`}`);
  }
  const other = names.get(name);
  if (other !== undefined && other !== subType) {
    throw invalid(`${path}: its package, ${name}, is the widget ${other}'s, which is installed`);
  }
  types.set(subType, name);
  names.set(name, subType);
}

/**
 * Whether the working copy keeps an object at `key` at any path. A widget whose type changed is
 * another path's object, and another package in a widget's folder replaces the one the working copy
 * has there, so its save may overwrite.
 */
export const keptAnywhere = (locals: ReadonlyMap<string, Local>, { type, id }: ObjectKey): boolean =>
  [...locals.values()].some(({ key }) => key?.type === type && key.id === id);

/** The objects the commit deletes: those `keys` names that none of its puts saves again. */
export const deletesOf = (keys: ObjectKey[], puts: readonly Put[]): ObjectKey[] =>
  keys.filter(({ type, id }) => !puts.some(({ record }) => record.type === type && record.id === id));

/** The path a file brought in is reported by: a file's own, or a widget's folder. */
export const importedPath = (path: string, remote: Remote): string => (remote.files === undefined ? remote.file.path : path);

/**
 * The save, or the data file, that brings a folder's file into the working copy, but a brick's,
 * which takes the metadata it reads first (brickSave). The user's settings take the file's part of
 * them and keep the working copy's device settings (withDeviceSettings), and the library's name is `library`, the one the sync keeps. A widget is
 * installed from the folder's files, as the user installs one, with the reference the lock gives
 * them, or as the workspace's own widget when it's one.
 */
export function saveOf(
  part: Exclude<Part, { kind: 'brick' }>, options: Pick<SyncOptions, 'folder' | 'now'>, library: string, local?: Pick<Local, 'record'>,
): SaveRequest | DataFile {
  switch (part.kind) {
    case 'dagboard':
      return { type: DAGBOARD, id: part.id, object: packAny(DagboardSchema, DAGBOARD, part.dagboard), searchMetadata: part.searchMetadata as SaveRequest['searchMetadata'] };
    case 'snapshot':
      return { type: SNAPSHOT, id: part.id, object: packAny(DagResultsSchema, SNAPSHOT, part.snapshot) };
    case 'user': {
      const own = local?.record && stored(UserSettingsSchema, USER_SETTINGS, local.record.object);
      return { type: USER_SETTINGS, id: part.id, object: packAny(UserSettingsSchema, USER_SETTINGS, withLibrary(withDeviceSettings(part.userSettings, own), library)) };
    }
    case 'appearance':
      return { type: APPEARANCE, id: part.id, object: packAny(AppearanceSchema, APPEARANCE, part.appearance) };
    case 'sources':
      return { type: SOURCES.type, id: SOURCES.id, object: sourcesObject(part.sources) };
    case 'widget': {
      const { pkg, pin, size, file, ref, own } = part;
      const record = {
        ...pin, size, source: `${options.folder.name}/${widgetFolder(pkg.manifest.widget.subType)}`, installed: options.now().toISOString(),
        ...(own === true ? { own } : ref !== undefined && { ref }),
      };
      return { ...widgetKey(pin.name), object: widgetObject({ record, file }) };
    }
    case 'data':
      return { path: part.path, bytes: part.bytes };
  }
}

/** A brick's save, with the metadata `.dagboard/bricks/` keeps for its code, or else its runtime reads. */
export const brickSave = (part: Part & { kind: 'brick' }, metadata: FunctionMetadata): SaveRequest =>
  ({ type: FUNCTION_INFO, id: part.name, object: packAny(FunctionInfoSchema, FUNCTION_INFO, create(FunctionInfoSchema, { code: part.code, metadata })) });
