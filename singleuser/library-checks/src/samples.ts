// The default library's checks of its samples, on the release that the app pins: each .dgb file
// in dagboards/ is a valid dagboard that its index lists, names only the library's own bricks, by
// relative reference, and fits their API by brick-api.ts's check, as the editor checks a dagboard
// when it opens. compute.ts computes them. No snapshot is compared: the app keeps those.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { type BrickIds, defaultLibraryBrickIds, isRelativeReference, readDgb } from '@microquant/contracts/dgb';
import {
  DAGBOARDS_FOLDER, DGB_EXTENSION, dgbPath, libraryNames as workspaceLibraryNames, PYPROJECT, pythonLibraryFolder, readSettings, rLibraryFolder as workspaceRFolder,
  SAMPLES_INDEX, SETTINGS_FILE,
} from '@microquant/contracts/repo-layout';
import { storedLibraryBrickId } from '@microquant/contracts/sources';
import { fromJson, type JsonValue } from '@bufbuild/protobuf';
import { DAGSchema, type DAGJson } from '@microquant/contracts/shared/dag';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import { FunctionMetadataSchema, type FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import { dagFunctionNodes, outOfSyncNodes, type SlotChange } from '@microquant/model/dashboards/utils/brick-api';
import { fromGatewayJson, toGatewayJson } from '@microquant/monoserver/protojson';
import { LIBRARY_RELEASE, releasedSamples } from '@microquant/pyodide-host/library';
import { readDescription } from '@microquant/r-bridge/read-library';

/**
 * The default library's root: the libraries of the release that the app pins, as the Pyodide
 * host's build reads them (LIBRARY_RELEASE), in either layout of libraryFolders().
 */
export const LIBRARY_ROOT = LIBRARY_RELEASE.root;

/** The folder of the release's samples: dagboards/, each a .dgb file, with their index.json, and answers/. */
export const SAMPLES_ROOT = releasedSamples();

/** The folder of the libraries, each with its pyproject.toml, in a library's root. */
export const LIBRARIES_FOLDER = 'py';

/** The folder of the R libraries, each an R package with its DESCRIPTION, in a library's root. */
export const R_LIBRARIES_FOLDER = 'r';

const DESCRIPTION = 'DESCRIPTION';

/**
 * The folders of a library root's libraries in `language`, by name, as release.py finds them: in
 * the language's folder, py/<name> or r/<name>, or in a folder of their own beside them that holds
 * a library in both languages, <name>/py and <name>/r, as the samples' release unpacks in format 3,
 * or a workspace in format 4, whose settings.json names its libraries: its Python library's package,
 * <name>/logicbricks/python/<library>, and its R package, <name>/logicbricks/r/<library>.
 */
export function libraryFolders(root: string, language: typeof LIBRARIES_FOLDER | typeof R_LIBRARIES_FOLDER): string[] {
  const marker = language === LIBRARIES_FOLDER ? PYPROJECT : DESCRIPTION;
  const own = join(root, language);
  const found: [string, string][] = !existsSync(own) ? [] : readdirSync(own, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(own, entry.name, marker)))
    .map((entry) => [entry.name, join(own, entry.name)]);
  for (const entry of existsSync(root) ? readdirSync(root, { withFileTypes: true }) : []) {
    if (!entry.isDirectory() || entry.name === LIBRARIES_FOLDER || entry.name === R_LIBRARIES_FOLDER) continue;
    if (existsSync(join(root, entry.name, language, marker))) {
      found.push([entry.name, join(root, entry.name, language)]);
      continue;
    }
    const settings = join(root, entry.name, SETTINGS_FILE);
    if (!existsSync(settings)) continue;
    const names = workspaceLibraryNames(readSettings(readFileSync(settings, 'utf8')));
    const folder = language === LIBRARIES_FOLDER
      ? join(root, entry.name, pythonLibraryFolder(names.python))
      : names.r === undefined ? undefined : join(root, entry.name, workspaceRFolder(names.r));
    if (folder !== undefined && existsSync(language === LIBRARIES_FOLDER ? join(folder, '__init__.py') : join(folder, DESCRIPTION))) {
      found.push([entry.name, folder.replace(/\/$/, '')]);
    }
  }
  return found.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, folder]) => folder);
}

/** The folder of the answers that web APIs gave the samples' bricks, in a library's root. */
export const ANSWERS_FOLDER = 'answers';

/** A sample as its index lists it, with its dagboard, its bricks named by the app's ids. */
export interface LibrarySample {
  /** Its dagboard's title, which names its file. */
  id: string;
  /** The name of its other files, such as its answers, answers/<file>.json. */
  file: string;
  dagboard: DagboardJson;
}

/** The samples of a library's root, and what's wrong with its files, one line each. */
export interface ReadSamples {
  samples: LibrarySample[];
  problems: string[];
}

/**
 * The names of the libraries in a library's root, as the app calls them: each pyproject.toml's
 * [tool.bricks] name, or in format 4 its package's, which settings.json names, and each R package's
 * name, in the folders libraryFolders() finds, sorted.
 */
export function libraryNames(root = LIBRARY_ROOT): string[] {
  const python = libraryFolders(root, LIBRARIES_FOLDER).map((folder) => {
    if (!existsSync(join(folder, PYPROJECT))) return basename(folder);
    const name = bricksName(readFileSync(join(folder, PYPROJECT), 'utf8'));
    if (name === undefined) throw new Error(`${join(folder, PYPROJECT)} has no [tool.bricks] name`);
    return name;
  });
  const r = libraryFolders(root, R_LIBRARIES_FOLDER).map(rPackageName);
  return [...python, ...r].sort();
}

/** The name of the R package in `folder`, from its DESCRIPTION. */
export function rPackageName(folder: string): string {
  const name = readDescription(readFileSync(join(folder, DESCRIPTION), 'utf8')).Package;
  if (!name) throw new Error(`${join(folder, DESCRIPTION)} has no Package`);
  return name;
}


// The name in pyproject.toml's [tool.bricks] table
function bricksName(text: string): string | undefined {
  const table = /^\[tool\.bricks\][ \t]*(?:#.*)?$/m.exec(text);
  if (table === null) return undefined;
  const rest = text.slice(table.index + table[0].length);
  const body = rest.slice(0, /^\[/m.exec(rest)?.index ?? rest.length);
  return /^name[ \t]*=[ \t]*"([^"\n]+)"/m.exec(body)?.[1];
}

/** How the samples of the libraries `names` name their bricks, `<library>.<module.path>`, and the app's ids for them. */
export const sampleBrickIds = (names: Iterable<string>): BrickIds => defaultLibraryBrickIds(names);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The samples that `root`'s dagboards/index.json lists, in its order, and what's wrong with the
 * files: an index that isn't one, an entry with no id or file, or one that another has too; a
 * sample with no .dgb file, or one that isn't a valid dagboard of its title; a brick named other
 * than by its relative reference, `<library>.<module.path>`, or one of a library that `libraries`,
 * a library's root, doesn't have; a .dgb file that the index doesn't list; and answers for no
 * sample. `libraries` is the release's root for its samples, and otherwise `root` itself, as a
 * library's root made for a test holds its libraries and its samples together.
 */
export function readSamples(root = SAMPLES_ROOT, libraries = root === SAMPLES_ROOT ? LIBRARY_ROOT : root): ReadSamples {
  const problems: string[] = [];
  const ids = sampleBrickIds(libraryNames(libraries));
  let index: unknown;
  try {
    index = JSON.parse(readFileSync(join(root, SAMPLES_INDEX), 'utf8'));
  } catch (err) {
    return { samples: [], problems: [`${SAMPLES_INDEX} can't be read: ${err instanceof Error ? err.message : String(err)}`] };
  }
  if (!isObject(index) || !Array.isArray(index.samples)) {
    return { samples: [], problems: [`${SAMPLES_INDEX} has no "samples" list`] };
  }
  const samples: LibrarySample[] = [];
  const seen = { id: new Set<string>(), file: new Set<string>() };
  index.samples.forEach((entry, at) => {
    const where = `${SAMPLES_INDEX}'s sample ${at + 1}`;
    if (!isObject(entry) || typeof entry.id !== 'string' || entry.id === '' || typeof entry.file !== 'string' || entry.file === '') {
      problems.push(`${where} has no "id" or "file"`);
      return;
    }
    const { id, file } = entry;
    for (const [key, value] of [['id', id], ['file', file]] as const) {
      if (seen[key].has(value)) problems.push(`${where}'s ${key}, ${JSON.stringify(value)}, is another sample's`);
      seen[key].add(value);
    }
    const path = dgbPath(id);
    if (!existsSync(join(root, path))) {
      problems.push(`"${id}" has no ${path}`);
      return;
    }
    const found = readSample(root, path, id, ids);
    problems.push(...found.problems);
    if (found.dagboard !== undefined) samples.push({ id, file, dagboard: found.dagboard });
  });
  const listed = new Set([...seen.id].map(dgbPath));
  for (const name of readdirSync(join(root, DAGBOARDS_FOLDER)).sort()) {
    const path = `${DAGBOARDS_FOLDER}/${name}`;
    if (name.endsWith(DGB_EXTENSION) && !listed.has(path)) problems.push(`${path} isn't in ${SAMPLES_INDEX}`);
  }
  if (existsSync(join(root, ANSWERS_FOLDER))) {
    for (const name of readdirSync(join(root, ANSWERS_FOLDER)).sort()) {
      if (name.endsWith('.json') && !seen.file.has(name.slice(0, -'.json'.length))) {
        problems.push(`${ANSWERS_FOLDER}/${name} answers no sample: ${SAMPLES_INDEX} has no sample whose file is ${JSON.stringify(name.slice(0, -'.json'.length))}`);
      }
    }
  }
  return { samples, problems };
}

// A sample's .dgb file, read with the app's brick ids, and what's wrong with it
function readSample(root: string, path: string, id: string, ids: BrickIds): { dagboard?: DagboardJson; problems: string[] } {
  const text = readFileSync(join(root, path));
  let read;
  try {
    read = readDgb(text, ids);
  } catch (err) {
    return { problems: [`${path}: ${err instanceof Error ? err.message : String(err)}`] };
  }
  const problems: string[] = [];
  if (read.title !== id) problems.push(`${path} holds the dagboard ${JSON.stringify(read.title)}, not ${JSON.stringify(id)}`);
  // The file's own references, before readDgb resolves them
  const file = JSON.parse(new TextDecoder().decode(text)) as { dagboard: DagboardJson };
  const refs = Object.values(file.dagboard.dag?.nodes ?? {}).flatMap((node) => (node.function?.functionId === undefined ? [] : [node.function.functionId]));
  for (const ref of [...new Set(refs)].sort()) {
    if (!isRelativeReference(ref)) problems.push(`${path} names ${ref}: a sample names a brick by its relative reference, <library>.<module.path>`);
    else if (read.unresolved.includes(ref)) problems.push(`${path} names ${ref}, which isn't a brick of this library's libraries`);
  }
  return { dagboard: read.dagboard, problems };
}

/** A library's file, as bridge_core.library writes it: its name, and each brick's module path and FunctionInfo. */
export interface LibraryFileJson {
  name: string;
  bricks: { path: string; info: JsonValue }[];
}

/**
 * The bricks' metadata that `libraries`, the libraries' files, describe, by the app's brick id,
 * `_root.lib/<library>/<module.path>`.
 */
export function describedBricks(libraries: readonly LibraryFileJson[]): Map<string, FunctionMetadataJson> {
  const bricks = new Map<string, FunctionMetadataJson>();
  for (const { name, bricks: own } of libraries) {
    for (const { path, info } of own) bricks.set(storedLibraryBrickId({ library: name, path }), (info as { metadata?: FunctionMetadataJson } | null)?.metadata ?? {});
  }
  return bricks;
}

// A slot change, as the editor's out-of-sync notice says it
function changeText(side: 'input' | 'output', change: SlotChange): string {
  const what = { added: 'is new', removed: 'is gone', retyped: 'changed its type', default: 'changed its default', moved: 'moved' }[change.kind];
  return `${side} ${change.name} ${what}`;
}

/**
 * Where a sample's function nodes don't fit their bricks, one line each: a brick that `bricks`, the
 * library's bricks' metadata by the app's id, doesn't have, or one whose slots changed from the
 * node's, by brick-api.ts's outOfSyncNodes. None when every node fits. The model reads
 * both in the API gateway's JSON, which emits what protojson leaves out, as the editor gets them.
 */
export function apiProblems(sample: LibrarySample, bricks: ReadonlyMap<string, FunctionMetadataJson>, ids: BrickIds): string[] {
  const dag = toGatewayJson(DAGSchema, fromJson(DAGSchema, (sample.dagboard.dag ?? {}) as JsonValue)) as DAGJson;
  const metadata = Object.fromEntries([...bricks].map(([id, json]) => [id, toGatewayJson(FunctionMetadataSchema, fromGatewayJson(FunctionMetadataSchema, json as JsonValue)) as FunctionMetadataJson]));
  const outOfSync = outOfSyncNodes(dagFunctionNodes(dag), metadata);
  return Object.entries(outOfSync).map(([id, sync]) => {
    const where = `"${sample.id}", node ${id} (${ids.reference(sync.functionId)})`;
    if (sync.kind === 'missing') return `${where}: the library has no such brick`;
    const changes = [...sync.changes.inputs.map((change) => changeText('input', change)), ...sync.changes.outputs.map((change) => changeText('output', change))];
    return `${where} doesn't fit its brick: ${changes.join(', ')}`;
  });
}
