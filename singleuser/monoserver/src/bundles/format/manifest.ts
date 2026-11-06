// The manifest, manifest.json, as a bundle's writing gives it: the format version, the edition
// and build, the runtime lock, and an entry per dagboard, brick and setting, each naming its file.
// Also the search metadata a manifest gives its dagboards, read without the rest of the bundle.

import { toJson } from '@bufbuild/protobuf';
import type { BundleSearchMetadata } from '@microquant/contracts/bundles';
import { RuntimeDescriptorSchema, type RuntimeDescriptor } from '@microquant/contracts/shared/runtime';
import { canonicalJson, compare, invalid, parseJson } from '../files.ts';
import { Fields, readSearchMetadata } from './fields.ts';
import { runtimeKey } from './ids.ts';
import { APPEARANCE, APPEARANCE_PATH, dagboardPath, functionPath, snapshotPath, USER_SETTINGS, USER_SETTINGS_PATH } from './paths.ts';
import type { BundleSettings } from './types.ts';
import { checkReadable, EDITION, FORMAT_VERSION, header, MANIFEST } from './version.ts';

/** What a manifest names: the dagboards, with whether each has a snapshot, the bricks and the settings, each in id or type order. */
export interface ManifestContents {
  edition?: string;
  build: string;
  runtimes: RuntimeDescriptor[];
  dagboards: { id: string; searchMetadata: BundleSearchMetadata | null; snapshot: boolean }[];
  functions: string[];
  settings: { type: string; id: string }[];
}

/**
 * A manifest, as writeBundle writes it: its entries in id order, the runtimes in id order, the
 * settings in type order, and no `settings` without any. Throws INVALID_ARGUMENT for two runtimes
 * with one id.
 */
export function manifestFile({ edition = EDITION, build, runtimes, dagboards, functions, settings }: ManifestContents): Uint8Array {
  const keys = new Set<string>();
  const lock = [...runtimes].sort((a, b) => compare(runtimeKey(a.id), runtimeKey(b.id))).map((runtime) => {
    if (keys.has(runtimeKey(runtime.id))) {
      throw invalid(`the bundle has two runtimes ${JSON.stringify(runtimeKey(runtime.id))}`);
    }
    keys.add(runtimeKey(runtime.id));
    return toJson(RuntimeDescriptorSchema, runtime);
  });
  const dagboardEntries = [...dagboards].sort((a, b) => compare(a.id, b.id)).map(({ id, searchMetadata, snapshot }) => ({
    id, file: dagboardPath(id), searchMetadata: searchMetadata ?? null, ...(snapshot && { snapshot: snapshotPath(id) }),
  }));
  const functionEntries = [...functions].sort(compare).map((id) => ({ id, file: functionPath(id) }));
  const settingEntries = [...settings].sort((a, b) => compare(a.type, b.type))
    .map(({ type, id }) => ({ type, id, file: type === USER_SETTINGS ? USER_SETTINGS_PATH : APPEARANCE_PATH }));
  return canonicalJson({
    formatVersion: FORMAT_VERSION, edition, build, runtimes: lock, dagboards: dagboardEntries, functions: functionEntries,
    ...(settingEntries.length > 0 && { settings: settingEntries }),
  });
}

/** The settings' types and ids, in type order, as the manifest and the preview list them. */
export const settingsOf = ({ user, appearance }: BundleSettings): { type: string; id: string }[] => [
  ...(appearance === undefined ? [] : [{ type: APPEARANCE, id: appearance.id }]),
  ...(user === undefined ? [] : [{ type: USER_SETTINGS, id: user.id }]),
];

/**
 * The search metadata a manifest gives each of its dagboards, by id, leaving out the entries it
 * can't read. Throws INVALID_ARGUMENT for a manifest that isn't one, and FAILED_PRECONDITION for a
 * newer format version than this one.
 */
export function manifestSearchMetadata(bytes: Uint8Array): Map<string, BundleSearchMetadata | null> {
  const manifest = parseJson(MANIFEST, bytes);
  checkReadable(header(manifest).formatVersion);
  const metadata = new Map<string, BundleSearchMetadata | null>();
  new Fields(manifest, MANIFEST).list('dagboards').forEach((json, i) => {
    const where = `${MANIFEST}: dagboards[${i}]`;
    try {
      const entry = new Fields(json, where);
      metadata.set(entry.string('id'), readSearchMetadata(entry.value('searchMetadata'), `${where}: searchMetadata`));
    } catch {
      // Left out, as an entry that isn't there
    }
  });
  return metadata;
}
