// Each of a bundle's files on its own, as one part: what writing gives for a dagboard, a snapshot,
// a temporary brick, a setting or a data file, and reading one back by its path, with the checks
// reading the whole bundle makes of it. A folder's sync writes and reads its files one at a time.

import { toJson, type DescMessage } from '@bufbuild/protobuf';
import { DagResultsSchema } from '@microquant/contracts/shared/dag';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { FunctionInfoSchema } from '@microquant/contracts/shared/faasd';
import { AppearanceSchema, UserSettingsSchema } from '@microquant/contracts/shared/settings';
import { canonicalJson, invalid, parseJson } from '../files.ts';
import { Fields, readMessage } from './fields.ts';
import { checkBrickId, checkId, checkRuntime } from './ids.ts';
import {
  APPEARANCE_PATH, checkDataPath, DAGBOARDS, dagboardPath, DATA, dataPath, FUNCTIONS, functionPath, SNAPSHOTS, snapshotPath, USER_SETTINGS_PATH,
} from './paths.ts';
import type { BundlePart } from './types.ts';

/** A part's file, its path and bytes, as writeBundle writes it. Throws INVALID_ARGUMENT for a part that readBundle would refuse. */
export function partFile(part: BundlePart): { path: string; bytes: Uint8Array } {
  switch (part.kind) {
    case 'dagboard':
      checkId(part.id, 'dagboard');
      return { path: dagboardPath(part.id), bytes: canonicalJson({ id: part.id, dagboard: toJson(DagboardSchema, part.dagboard) }) };
    case 'snapshot':
      checkId(part.id, 'dagboard');
      return { path: snapshotPath(part.id), bytes: canonicalJson({ id: part.id, dagResults: toJson(DagResultsSchema, part.snapshot) }) };
    case 'function':
      checkBrickId(part.id, 'the bundle');
      checkRuntime(part.id, part.info, 'the bundle');
      return { path: functionPath(part.id), bytes: canonicalJson({ id: part.id, functionInfo: toJson(FunctionInfoSchema, part.info) }) };
    case 'user':
      checkId(part.id, 'setting');
      return { path: USER_SETTINGS_PATH, bytes: canonicalJson({ id: part.id, userSettings: toJson(UserSettingsSchema, part.userSettings) }) };
    case 'appearance':
      checkId(part.id, 'setting');
      return { path: APPEARANCE_PATH, bytes: canonicalJson({ id: part.id, appearance: toJson(AppearanceSchema, part.appearance) }) };
    case 'data':
      checkDataPath(part.path);
      return { path: dataPath(part.path), bytes: part.bytes };
  }
}

/**
 * Reads one of a bundle's files by its path, with what readBundle checks of it, and that its name is
 * the one its id gives: undefined for a path that holds no part, such as the manifest's. Throws
 * INVALID_ARGUMENT for a file that can't be read.
 */
export function readPart(path: string, bytes: Uint8Array): BundlePart | undefined {
  if (path.startsWith(DATA)) {
    checkDataPath(path.slice(DATA.length));
    return { kind: 'data', path: path.slice(DATA.length), bytes };
  }
  const kind = path.startsWith(DAGBOARDS) ? 'dagboard' : path.startsWith(SNAPSHOTS) ? 'snapshot' : path.startsWith(FUNCTIONS) ? 'function'
    : path === USER_SETTINGS_PATH ? 'user' : path === APPEARANCE_PATH ? 'appearance' : undefined;
  if (kind === undefined) {
    return undefined;
  }
  const fields = new Fields(parseJson(path, bytes), path);
  const id = fields.string('id');
  const read = <Desc extends DescMessage>(schema: Desc, field: string) => readMessage(schema, fields.value(field), `${path}: ${field}`);
  let part: BundlePart;
  switch (kind) {
    case 'dagboard':
      checkId(id, 'dagboard', path);
      part = { kind, id, dagboard: read(DagboardSchema, 'dagboard') };
      break;
    case 'snapshot':
      checkId(id, 'dagboard', path);
      part = { kind, id, snapshot: read(DagResultsSchema, 'dagResults') };
      break;
    case 'function':
      checkBrickId(id, path);
      part = { kind, id, info: read(FunctionInfoSchema, 'functionInfo') };
      checkRuntime(id, part.info, path);
      break;
    case 'user':
      checkId(id, 'setting', path);
      part = { kind, id, userSettings: read(UserSettingsSchema, 'userSettings') };
      break;
    case 'appearance':
      checkId(id, 'setting', path);
      part = { kind, id, appearance: read(AppearanceSchema, 'appearance') };
      break;
  }
  const own = partFile(part).path;
  if (own !== path) {
    throw invalid(`${path} holds ${JSON.stringify(id)}, whose file is ${own}`);
  }
  return part;
}
