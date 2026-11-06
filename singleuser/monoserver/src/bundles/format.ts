// Bundle format 1: a workspace, or some of its dagboards, as one zip. Export
// writes format 3 (repo.ts), and the samples are still packed in this one, which import reads.
//
//   manifest.json          the format version, the edition and build, the runtime lock, and an
//                          entry per dagboard and brick with its id and file
//   dagboards/<id>.json    {"id", "dagboard"}: a mq.dagboard.Dagboard in protojson
//   functions/<id>.json    {"id", "functionInfo"}: a temporary brick's mq.faasd.FunctionInfo, its
//                          code and metadata. Library bricks stay ids in the dagboards, and their
//                          package is in the runtime lock
//   snapshots/<id>.json    {"id", "dagResults"}: a dagboard's last mq.dag.DagResults, under its id
//   settings/user.json     {"id", "userSettings"}: the user's mq.settings.UserSettings
//   settings/appearance.json
//                          {"id", "appearance"}: the mq.settings.Appearance. Only a workspace's
//                          bundle has settings, each named in the manifest's optional `settings`
//   data/<path>            files kept as bytes, unchanged
//
// File names come from ids (fileName), but the id inside each file is the one that counts: a
// file's name is never read as an id, and the manifest must name each file by the id it holds.
// The same contents always give the same bytes (files.ts). There's no IndexedDB or router here, so
// the format can move to common/ when the enterprise importer needs it.
//
// This module keeps the reading and writing of a whole bundle, in the order of its checks. Its
// parts are in format/: what a bundle holds (types.ts), the format version and the manifest's
// header (version.ts), where each part is kept (paths.ts), the ids' checks (ids.ts), the JSON
// fields with errors that say where (fields.ts), each file on its own (parts.ts), the manifest's
// writing (manifest.ts) and its entries' reading (entries.ts), and what a dagboard uses (uses.ts).

import { invalid, unzip, zip } from './files.ts';
import { dataFiles, ManifestEntries } from './format/entries.ts';
import { manifestFile, settingsOf } from './format/manifest.ts';
import { partFile } from './format/parts.ts';
import type { Bundle, BundleContents, BundleHeader, BundlePart } from './format/types.ts';
import { checkReadable, EDITION, header, MANIFEST, manifestOf } from './format/version.ts';

export { runtimeKey } from './format/ids.ts';
export { manifestSearchMetadata, settingsOf } from './format/manifest.ts';
export { partFile, readPart } from './format/parts.ts';
export { APPEARANCE, dagboardPath, USER_SETTINGS } from './format/paths.ts';
export type { Bundle, BundleContents, BundleData, BundleDagboard, BundleFunction, BundleHeader, BundlePart, BundleSettings } from './format/types.ts';
export { bricksOf, widgetTypesOf } from './format/uses.ts';
export { EDITION, FORMAT_VERSION, MANIFEST } from './format/version.ts';

/**
 * Writes a bundle. Dagboards and bricks are in id order, the runtimes in id order, the settings in
 * type order, and the data in path order, so the same contents give the same bytes. A bundle
 * without settings has no `settings` in its manifest. Throws INVALID_ARGUMENT for contents that
 * readBundle would refuse.
 */
export function writeBundle({ edition = EDITION, build, runtimes, dagboards, functions, data, settings = {} }: BundleContents): Uint8Array {
  const files = new Map<string, Uint8Array>();
  const add = (part: BundlePart) => {
    const { path, bytes } = partFile(part);
    files.set(path, bytes);
  };
  const ids = new Set<string>();
  const unique = (id: string, what: string) => {
    if (ids.has(`${what}\0${id}`)) {
      throw invalid(`the bundle has two ${what}s ${JSON.stringify(id)}`);
    }
    ids.add(`${what}\0${id}`);
  };

  for (const { id, dagboard, snapshot } of dagboards) {
    add({ kind: 'dagboard', id, dagboard });
    unique(id, 'dagboard');
    if (snapshot !== undefined) {
      add({ kind: 'snapshot', id, snapshot });
    }
  }
  for (const { id, info } of functions) {
    add({ kind: 'function', id, info });
    unique(id, 'brick');
  }
  if (settings.appearance !== undefined) {
    add({ kind: 'appearance', ...settings.appearance });
  }
  if (settings.user !== undefined) {
    add({ kind: 'user', ...settings.user });
  }
  for (const { path, bytes } of data) {
    add({ kind: 'data', path, bytes });
    unique(path, 'data file');
  }
  files.set(MANIFEST, manifestFile({
    edition,
    build,
    runtimes,
    dagboards: dagboards.map(({ id, searchMetadata, snapshot }) => ({ id, searchMetadata, snapshot: snapshot !== undefined })),
    functions: functions.map(({ id }) => id),
    settings: settingsOf(settings),
  }));
  return zip(files);
}

/**
 * Reads a bundle's header from its manifest, whatever its format version, inflating nothing
 * else. Throws INVALID_ARGUMENT for bytes that aren't a zip, or a manifest without a version.
 */
export function peekBundle(bytes: Uint8Array): BundleHeader {
  return peekBundleFiles(unzip(bytes, (path) => path === MANIFEST));
}

/** A bundle's header, as peekBundle reads it, from its files. */
export function peekBundleFiles(files: Map<string, Uint8Array>): BundleHeader {
  return header(manifestOf(files));
}

/**
 * Reads a bundle. Throws FAILED_PRECONDITION for a newer format version than this one, and
 * INVALID_ARGUMENT for a malformed zip, manifest or file, or a brick whose id isn't
 * `_private/<name>`. A setting of a type this app doesn't know is left out, as unknown manifest
 * fields are.
 */
export function readBundle(bytes: Uint8Array): Bundle {
  return readBundleFiles(unzip(bytes));
}

/**
 * A bundle, as readBundle reads it, from its files: the version first, then the manifest's
 * runtimes, dagboards, bricks and settings, each with the files it names, then the data files.
 */
export function readBundleFiles(files: Map<string, Uint8Array>): Bundle {
  const manifest = manifestOf(files);
  checkReadable(header(manifest).formatVersion);
  const entries = new ManifestEntries(files, manifest);
  const runtimes = entries.runtimes();
  const dagboards = entries.dagboards();
  const functions = entries.functions();
  const settings = entries.settings();
  const data = dataFiles(files);
  return {
    ...header(manifest), edition: entries.fields.string('edition'), build: entries.fields.string('build'), runtimes, dagboards, functions, data, settings,
  };
}
