// Where the dagboards imported from outside the app came from (item 3): each
// dagboard the user trusted, by its id, with the name of the file it came from, when the user
// trusted it, and the SHA-256 of the code of each of the workspace's bricks it used then. A source
// the user added has its origin too: a repo, with the commit trusted, a folder, a folder
// in a cloud drive, by the drive's id for it, or a file, and its pin, what the source had then, which an update compares with what it has now:
// the SHA-256 of each brick the dagboard used, of the dagboard, of each data file, and of each
// widget the source carried, of its files. A record has the SHA-256 of the files
// of each widget the dagboard used then too, by its type, and of each of those files, by its path in
// the widget's folder, which says which of them changed. The store
// keeps them all in one object, SOURCES, a google.protobuf.Struct since no proto describes them,
// and the repo layout in `.dagboard/sources.json`, as the same JSON with its keys sorted:
//
//   {"dagboards": {"<title>": {"bricks": {"<module.path>": "<SHA-256>"}, "file": "<name>", "origin": {...},
//     "pin": {"bricks": {...}, "dagboard": "<SHA-256>", "data": {"<path>": "<SHA-256>"}, "widgets": {"<name>": "<SHA-256 in hex>"}},
//     "trusted": "<RFC 3339>", "widgetFiles": {"<type>": {"<path>": "<SHA-256 in hex>"}}, "widgets": {"<type>": "<SHA-256 in hex>"}}}}
//
// A dagboard is untrusted again once a brick it uses has code that another import brought in: code
// that another dagboard's record has for that brick, and this one's doesn't. So is one whose widget
// has files that another import brought in, by the same rule. The user's own edits,
// in the app or in the workspace's folder, give code that no record has, so they never count. An
// import writes the records of the dagboards it writes: a trusting one records its source, and one
// trusted as it is, a backup's or a sample's, takes a backup's records, or leaves none. Trusting a
// dagboard again records its bricks and widgets as they are, and deleting a dagboard forgets its record. An
// update records the new origin and pin, and the bricks and widgets as they are once updated.

import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import { isRef, type BundleOrigin, type DagboardSource } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { DRIVE_PROVIDERS, type DriveProvider } from '@microquant/contracts/storage';
import { widgetFolder } from '@microquant/contracts/widget-packages';
import { isObject } from '../json.ts';
import type { ObjectKey, ObjectStore, SaveRequest } from '../store/object-store.ts';
import { canonicalJson, compare, invalid, parseJson, sha256 } from './files.ts';

/** The object the store keeps the sources in. */
export const SOURCES: ObjectKey = { type: 'google.protobuf.Struct', id: 'dagboard.sources' };

/** Where the repo layout keeps them. */
export const REPO_SOURCES = '.dagboard/sources.json';

/** A dagboard's source, as the user trusted it. */
export interface SourceRecord {
  /** The name of what it was imported from: a file's, or an origin's (originName). */
  file: string;
  /** Where it came from, for a source the user added. */
  origin?: BundleOrigin;
  /** When the user trusted it, in RFC 3339. */
  trusted: string;
  /** The SHA-256, in base64, of each of the workspace's bricks' code it used then, by the brick's name, `<module.path>` of `_private/<module.path>`. */
  bricks: Record<string, string>;
  /** The SHA-256 of the files of each installed widget it used then, by the widget's type, in lower-case hex (widgetFilesSha256). None for a record from before. */
  widgets?: Record<string, string>;
  /** The SHA-256 of each of those widgets' files, by type, then by the file's path in the widget's folder (widgetFileSha256s). None for a record from before. */
  widgetFiles?: Record<string, Record<string, string>>;
  /** What the source had when the user trusted it, for an origin's updates. */
  pin?: SourcePin;
}

/**
 * What a source the user added had when the user trusted it: an update takes a file's
 * new version where the workspace's is still this one. Each is a SHA-256, in base64.
 */
export interface SourcePin {
  /** The code of each brick of the source the dagboard used, by name. */
  bricks: Record<string, string>;
  /** The dagboard, with its search metadata, as WorkspaceBundles hashes it. */
  dagboard: string;
  /** Each data file of the source, by its path in `data/`. */
  data: Record<string, string>;
  /**
   * Each widget the source carried, by its package's name: the SHA-256 of its files, in lower-case
   * hex (widgetFilesSha256), or of its package file for a pin from before. None when it carried none.
   */
  widgets?: Record<string, string>;
}

/** The sources, by dagboard id. */
export type Sources = Map<string, SourceRecord>;

/** The sources as their JSON holds them. Throws INVALID_ARGUMENT, naming `where`, for JSON that doesn't hold them. */
function readSources(json: JsonValue | null | undefined, where: string): Sources {
  const sources: Sources = new Map();
  if (json === null || json === undefined) {
    return sources;
  }
  const dagboards = isObject(json) ? json.dagboards ?? {} : undefined;
  if (!isObject(dagboards)) {
    throw invalid(`${where} must hold {"dagboards": {"<title>": {"file", "trusted", "bricks"}}}`);
  }
  for (const [id, record] of Object.entries(dagboards)) {
    const bricks = isObject(record) ? record.bricks ?? {} : undefined;
    const widgets = isObject(record) ? record.widgets : undefined;
    const widgetFiles = isObject(record) ? record.widgetFiles : undefined;
    const origin = isObject(record) ? readOrigin(record.origin) : undefined;
    const pin = isObject(record) ? readPin(record.pin) : undefined;
    if (!isObject(record) || typeof record.file !== 'string' || typeof record.trusted !== 'string' || !hashes(bricks)
      || (widgets !== undefined && !hashes(widgets)) || (widgetFiles !== undefined && !(isObject(widgetFiles) && Object.values(widgetFiles).every(hashes)))
      || origin === null || pin === null) {
      throw invalid(`${where}: the source of ${JSON.stringify(id)} must be {"file", "trusted", "bricks"}, its bricks' hashes by name, its widgets' by type and their files' by type and path, its origin and pin, if any`);
    }
    sources.set(id, {
      file: record.file, ...(origin && { origin }), trusted: record.trusted, bricks, ...(widgets !== undefined && { widgets }),
      ...(widgetFiles !== undefined && { widgetFiles: widgetFiles as Record<string, Record<string, string>> }), ...(pin && { pin }),
    });
  }
  return sources;
}

/** The sources' JSON, with the dagboards in id order. */
function sourcesJson(sources: Sources): JsonObject {
  const dagboards: JsonObject = {};
  for (const id of [...sources.keys()].sort(compare)) {
    const { file, origin, trusted, bricks, widgets, widgetFiles, pin } = sources.get(id)!;
    dagboards[id] = {
      file, ...(origin && { origin: originJson(origin) }), trusted, bricks, ...(widgets && { widgets }), ...(widgetFiles && { widgetFiles }), ...(pin && { pin: { ...pin } }),
    };
  }
  return { dagboards };
}

/** `.dagboard/sources.json`, in the same bytes for the same sources. */
export const sourcesFile = (sources: Sources): Uint8Array => canonicalJson(sourcesJson(sources));

/** The sources in `.dagboard/sources.json`. Throws INVALID_ARGUMENT for a file that doesn't hold them. */
export const readSourcesFile = (bytes: Uint8Array): Sources => readSources(parseJson(REPO_SOURCES, bytes), REPO_SOURCES);

/** The sources as the store keeps them: a google.protobuf.Struct in the gateway's JSON. */
export const sourcesObject = (sources: Sources): JsonObject => ({ '@type': SOURCES.type, ...sourcesJson(sources) });

/** The sources in their stored object. Throws INVALID_ARGUMENT for one that doesn't hold them. */
export function storedSources(object: JsonObject | null): Sources {
  if (object === null) {
    return new Map();
  }
  return readSources({ dagboards: object.dagboards ?? null }, 'the sources');
}

/** The store's sources, or none. */
export async function readStoredSources(store: ObjectStore): Promise<Sources> {
  try {
    return storedSources((await store.get(SOURCES.type, SOURCES.id)).object);
  } catch (err) {
    if (err instanceof RpcError && err.code === Code.NOT_FOUND) {
      return new Map();
    }
    throw err;
  }
}

/** What writes these sources to the store: a save, or the delete of an object with none, so a workspace that never imported from outside has none. */
export function sourcesWrite(sources: Sources): { save: SaveRequest[]; delete: ObjectKey[] } {
  return sources.size === 0
    ? { save: [], delete: [SOURCES] }
    : { save: [{ type: SOURCES.type, id: SOURCES.id, object: sourcesObject(sources) }], delete: [] };
}

/** The SHA-256 of a brick's code, in base64, as a source records it. */
export const codeHash = (code: string): Promise<string> => sha256(new TextEncoder().encode(code));

/**
 * The bricks of the dagboard `id` whose code another import changed since the user trusted it,
 * by name, in order: of the bricks it uses, `used`, those whose code now, as `hashes` gives it by
 * name, isn't what its record has, and is what another dagboard's record has for that brick. A
 * dagboard without a record has none.
 */
export function changedBricks(id: string, used: Iterable<string>, sources: Sources, hashes: ReadonlyMap<string, string>): string[] {
  return changedSince(id, used, sources, hashes, ({ bricks }) => bricks);
}

/** The SHA-256 of an installed widget's files (widgetFilesSha256), and of each of them by its path in the widget's folder (widgetFileSha256s). */
export interface WidgetHashes {
  sha256: string;
  files: Record<string, string>;
}

/**
 * The widgets of the dagboard `id` whose files another import changed since the user trusted it,
 * by type, in order, by changedBricks()'s rule: of the types it uses, `used`, those whose installed
 * widget's files, as `hashes` gives their SHA-256 by type, aren't what its record has, and are what
 * another dagboard's record has for that type.
 */
export function changedWidgets(id: string, used: Iterable<string>, sources: Sources, hashes: ReadonlyMap<string, WidgetHashes>): string[] {
  const sha256s = new Map([...hashes].map(([type, { sha256 }]) => [type, sha256]));
  return changedSince(id, used, sources, sha256s, ({ widgets }) => widgets ?? {});
}

/**
 * The files of the changed widgets `types` whose SHA-256, as `hashes` gives it, isn't what `record`
 * has for them, by their paths in a repo, `widgets/<type>/<path>`, in order: all of a widget's files
 * when the record has none of them, as one from before has.
 */
export function changedWidgetFiles(record: SourceRecord, types: string[], hashes: ReadonlyMap<string, WidgetHashes>): string[] {
  return types.flatMap((type) => {
    const trusted = record.widgetFiles?.[type];
    return Object.entries(hashes.get(type)?.files ?? {})
      .filter(([path, sha256]) => trusted?.[path] !== sha256)
      .map(([path]) => `${widgetFolder(type)}${path}`);
  }).sort(compare);
}

// The names `used` whose hash now isn't what the record of `id` has, and is what another record has
function changedSince(
  id: string, used: Iterable<string>, sources: Sources, hashes: ReadonlyMap<string, string>, of: (record: SourceRecord) => Record<string, string>,
): string[] {
  const record = sources.get(id);
  if (record === undefined) {
    return [];
  }
  const changed = new Set<string>();
  for (const name of used) {
    const trusted = of(record)[name];
    const now = hashes.get(name);
    if (trusted === undefined || now === undefined || now === trusted) {
      continue;
    }
    for (const [other, theirs] of sources) {
      if (other !== id && of(theirs)[name] === now) {
        changed.add(name);
      }
    }
  }
  return [...changed].sort(compare);
}

/** A dagboard's source as the Bundles methods answer it, its bricks by id, with the bricks and widgets another import changed, and those widgets' files. */
export function dagboardSource(
  dagboard: string, { file, origin, trusted, bricks, widgets }: SourceRecord, changed: string[], changedTypes: string[] = [], changedFiles: string[] = [],
): DagboardSource {
  return {
    dagboard, file, ...(origin && { origin }), trusted,
    bricks: Object.fromEntries(Object.keys(bricks).sort(compare).map((name) => [`_private/${name}`, bricks[name]!])),
    changed: changed.map((name) => `_private/${name}`),
    ...(widgets !== undefined && { widgets: { ...widgets } }),
    ...(changedTypes.length > 0 && { changedWidgets: changedTypes }),
    ...(changedFiles.length > 0 && { changedWidgetFiles: changedFiles }),
  };
}

/** Forgets the source of a dagboard that's gone, if it has one. */
export async function forgetSource(store: ObjectStore, dagboard: string): Promise<void> {
  const sources = await readStoredSources(store);
  if (sources.delete(dagboard)) {
    await store.write(sourcesWrite(sources));
  }
}

/**
 * The origin `json` holds, undefined when it holds none, or null when it isn't one: a repo on
 * github.com or gitlab.com, `{kind: "git", repo: {host, path}, ref, commit}`, with a ref git takes
 * and a commit's full sha, a folder or a file, `{kind: "folder" | "file", name}`, or a folder in a
 * cloud drive, `{kind: "drive", drive, id, name}`.
 */
export function readOrigin(json: unknown): BundleOrigin | undefined | null {
  if (json === undefined || json === null) {
    return undefined;
  }
  if (typeof json !== 'object' || Array.isArray(json)) {
    return null;
  }
  const origin = json as Record<string, unknown>;
  if (origin.kind === 'folder' || origin.kind === 'file') {
    return typeof origin.name === 'string' && origin.name !== '' ? { kind: origin.kind, name: origin.name } : null;
  }
  if (origin.kind === 'drive') {
    return DRIVE_PROVIDERS.includes(origin.drive as DriveProvider) && typeof origin.id === 'string' && origin.id !== ''
      && typeof origin.name === 'string' && origin.name !== ''
      ? { kind: 'drive', drive: origin.drive as DriveProvider, id: origin.id, name: origin.name }
      : null;
  }
  const repo = origin.repo as Record<string, unknown> | null | undefined;
  if (origin.kind !== 'git' || (repo?.host !== 'github.com' && repo?.host !== 'gitlab.com') || typeof repo.path !== 'string'
    || !/^[^/]+(\/[^/]+)+$/.test(repo.path) || typeof origin.ref !== 'string' || !isRef(origin.ref) || typeof origin.commit !== 'string'
    || !/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(origin.commit)) {
    return null;
  }
  return { kind: 'git', repo: { host: repo.host, path: repo.path }, ref: origin.ref, commit: origin.commit };
}

// The pin `json` holds, undefined when it holds none, or null when it isn't one
function readPin(json: JsonValue | undefined): SourcePin | undefined | null {
  if (json === undefined || json === null) {
    return undefined;
  }
  const widgets = isObject(json) ? json.widgets : undefined;
  if (!isObject(json) || !hashes(json.bricks) || typeof json.dagboard !== 'string' || !hashes(json.data) || (widgets !== undefined && !hashes(widgets))) {
    return null;
  }
  return { bricks: json.bricks, dagboard: json.dagboard, data: json.data, ...(widgets !== undefined && { widgets }) };
}

// Whether `json` holds hashes by name
const hashes = (json: JsonValue | undefined): json is Record<string, string> => isObject(json) && Object.values(json).every((hash) => typeof hash === 'string');

// An origin's JSON, its keys as BundleOrigin has them
function originJson(origin: BundleOrigin): JsonObject {
  switch (origin.kind) {
    case 'git':
      return { kind: origin.kind, repo: { host: origin.repo.host, path: origin.repo.path }, ref: origin.ref, commit: origin.commit };
    case 'drive':
      return { kind: origin.kind, drive: origin.drive, id: origin.id, name: origin.name };
    default:
      return { kind: origin.kind, name: origin.name };
  }
}
