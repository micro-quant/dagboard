// The manifest's entries, each read with the file it names, as readBundle reads them: the runtime
// lock, the dagboards with their snapshots, the temporary bricks and the settings. A file is named
// at most once, in the folder its kind is kept in, and must hold the id its entry gives; each id is
// read once for its kind. Also the data files, which the manifest doesn't name.

import type { JsonValue } from '@bufbuild/protobuf';
import { DagResultsSchema } from '@microquant/contracts/shared/dag';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { FunctionInfoSchema } from '@microquant/contracts/shared/faasd';
import { RuntimeDescriptorSchema, type RuntimeDescriptor } from '@microquant/contracts/shared/runtime';
import { AppearanceSchema, UserSettingsSchema } from '@microquant/contracts/shared/settings';
import { compare, invalid, parseJson } from '../files.ts';
import { Fields, readMessage, readSearchMetadata } from './fields.ts';
import { checkBrickId, checkId, checkRuntime, runtimeKey } from './ids.ts';
import { APPEARANCE, checkDataPath, DAGBOARDS, DATA, FUNCTIONS, SETTINGS, SNAPSHOTS, USER_SETTINGS } from './paths.ts';
import type { BundleDagboard, BundleData, BundleFunction, BundleSettings } from './types.ts';
import { MANIFEST } from './version.ts';

/**
 * A manifest's entries over a bundle's files, read one list at a time. Each list throws
 * INVALID_ARGUMENT, saying which entry, for an entry or a file that can't be read.
 */
export class ManifestEntries {
  /** The manifest's own fields. */
  readonly fields: Fields;
  private readonly files: Map<string, Uint8Array>;
  // The files the manifest named so far, and the ids read so far, each under its kind
  private readonly named = new Set<string>();
  private readonly ids = new Set<string>();

  constructor(files: Map<string, Uint8Array>, manifest: JsonValue) {
    this.files = files;
    this.fields = new Fields(manifest, MANIFEST);
  }

  /** The runtime lock, each runtime with an id of its own. */
  runtimes(): RuntimeDescriptor[] {
    return this.fields.list('runtimes').map((json, i) => {
      const where = `${MANIFEST}: runtimes[${i}]`;
      const runtime = readMessage(RuntimeDescriptorSchema, json, where);
      if (runtime.id === undefined) {
        throw invalid(`${where} has no id`);
      }
      this.unique(runtimeKey(runtime.id), 'runtime', where);
      return runtime;
    });
  }

  /** The dagboards, each with its search metadata, and its snapshot when its entry names one. */
  dagboards(): BundleDagboard[] {
    return this.fields.list('dagboards').map((json, i): BundleDagboard => {
      const where = `${MANIFEST}: dagboards[${i}]`;
      const entry = new Fields(json, where);
      const id = entry.string('id');
      checkId(id, 'dagboard', where);
      this.unique(id, 'dagboard', where);
      const content = this.file(entry.string('file'), DAGBOARDS, where);
      content.sameId(id);
      const dagboard: BundleDagboard = {
        id,
        dagboard: readMessage(DagboardSchema, content.value('dagboard'), `${content.where}: dagboard`),
        searchMetadata: readSearchMetadata(entry.value('searchMetadata'), `${where}: searchMetadata`),
      };
      const snapshot = entry.value('snapshot');
      if (snapshot !== undefined && snapshot !== null) {
        if (typeof snapshot !== 'string') {
          throw invalid(`${where}: snapshot must be a file name`);
        }
        const results = this.file(snapshot, SNAPSHOTS, where);
        results.sameId(id);
        dagboard.snapshot = readMessage(DagResultsSchema, results.value('dagResults'), `${results.where}: dagResults`);
      }
      return dagboard;
    });
  }

  /** The temporary bricks, each naming its runtime. */
  functions(): BundleFunction[] {
    return this.fields.list('functions').map((json, i): BundleFunction => {
      const where = `${MANIFEST}: functions[${i}]`;
      const entry = new Fields(json, where);
      const id = entry.string('id');
      checkBrickId(id, where);
      this.unique(id, 'brick', where);
      const content = this.file(entry.string('file'), FUNCTIONS, where);
      content.sameId(id);
      const info = readMessage(FunctionInfoSchema, content.value('functionInfo'), `${content.where}: functionInfo`);
      checkRuntime(id, info, where);
      return { id, info };
    });
  }

  /** The settings of the types this app knows, leaving out the others, as unknown manifest fields are. */
  settings(): BundleSettings {
    const settings: BundleSettings = {};
    this.fields.list('settings').forEach((json, i) => {
      const where = `${MANIFEST}: settings[${i}]`;
      const entry = new Fields(json, where);
      const type = entry.string('type');
      const id = entry.string('id');
      checkId(id, 'setting', where);
      // A known type's file, which must hold the id
      const content = (): Fields => {
        this.unique(type, 'setting', where);
        const named = this.file(entry.string('file'), SETTINGS, where);
        named.sameId(id);
        return named;
      };
      if (type === USER_SETTINGS) {
        const user = content();
        settings.user = { id, userSettings: readMessage(UserSettingsSchema, user.value('userSettings'), `${user.where}: userSettings`) };
      } else if (type === APPEARANCE) {
        const appearance = content();
        settings.appearance = { id, appearance: readMessage(AppearanceSchema, appearance.value('appearance'), `${appearance.where}: appearance`) };
      }
    });
    return settings;
  }

  // A file the manifest names, read once
  private file(path: string, folder: string, where: string): Fields {
    if (!path.startsWith(folder) || !path.endsWith('.json')) {
      throw invalid(`${where}: ${JSON.stringify(path)} isn't a ${folder}*.json file`);
    }
    if (this.named.has(path)) {
      throw invalid(`${where}: ${path} is named twice`);
    }
    this.named.add(path);
    const json = this.files.get(path);
    if (json === undefined) {
      throw invalid(`${where}: the bundle has no ${path}`);
    }
    return new Fields(parseJson(path, json), path);
  }

  private unique(id: string, what: string, where: string): void {
    if (this.ids.has(`${what}\0${id}`)) {
      throw invalid(`${where}: a second ${what} ${JSON.stringify(id)}`);
    }
    this.ids.add(`${what}\0${id}`);
  }
}

/** The files in `data/`, in path order, each by its path there. Throws INVALID_ARGUMENT for a path that leaves it. */
export function dataFiles(files: Map<string, Uint8Array>): BundleData[] {
  const data: BundleData[] = [];
  for (const [path, bytes] of [...files].sort(([a], [b]) => compare(a, b))) {
    if (path.startsWith(DATA)) {
      checkDataPath(path.slice(DATA.length));
      data.push({ path: path.slice(DATA.length), bytes });
    }
  }
  return data;
}
