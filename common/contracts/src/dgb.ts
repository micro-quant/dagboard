// The dagboard file, .dgb, in format dgb/1: one dagboard as JSON that
// people can read, review in a pull request and merge. Both editions read and write it with this
// module, so they write identical files. A file names bricks by reference: its own source's by
// their module path alone, a relative reference, a library's <library>/<module.path>, a
// git library's at the commit the workspace's lock gives it so too, and a git library's at
// another commit pinned to it, <host>/<owner>/<repo>@<sha>/<module.path>.
// Each edition maps references to its own brick ids with a BrickIds.
//
// The file's reader and writer are here; the rest is in dgb/, one module per area, and re-exported
// here: DgbError in errors.ts; the references' forms in references.ts; the editions' brick ids in
// brick-ids.ts; the date pickers that use the current date in todays-dates.ts; and the file's
// canonical JSON in canonical-json.ts.
import { fromJson, type JsonValue, toJson } from '@bufbuild/protobuf';
import schemaJson from '../dgb/dgb.schema.json' with { type: 'json' };
import { type DagboardJson, DagboardSchema } from '../shared/ts/dagboard_pb.ts';
import { formatProblems, type JsonSchema, schemaProblems } from './json-schema.ts';
import { gitReference, publishedReference } from './sources.ts';
import type { BrickIds } from './dgb/brick-ids.ts';
import { canonicalJson, isObject } from './dgb/canonical-json.ts';
import { DgbError } from './dgb/errors.ts';
import { followsToday, inputWidgets, setTodaysDates } from './dgb/todays-dates.ts';

export { gitReference, publishedReference, type GitReference } from './sources.ts';
export {
  type BrickIds, defaultLibraryBrickIds, gitBrickIds, libraryBrickIds, lockedBrickIds, type OwnSource, packagesBrickIds, singleUserBrickIds,
} from './dgb/brick-ids.ts';
export { DgbError } from './dgb/errors.ts';
export { gitReferenceText, isRelativeReference, libraryReference, WORKSPACE_LIBRARY } from './dgb/references.ts';

/** The format this module reads and writes. */
export const DGB_FORMAT = 'dgb/1';

/** The file's JSON Schema, generated from the shared protos (dgb/dgb.schema.json). */
export const dgbSchema: JsonSchema = schemaJson;

/** A dagboard file's contents, with its bricks named by the edition's ids. */
export interface DgbFile {
  /** The dagboard's title, which is its id in the single-user app. */
  title: string;
  description?: string;
  icon?: string;
  tags?: string[];
  /** The dagboard, in protojson. */
  dagboard: DagboardJson;
}

/** A file as read, with the references that resolve to nothing. */
export interface DgbRead extends DgbFile {
  /**
   * The references that name a library the edition doesn't have, sorted. Their nodes keep the
   * reference as their brick id, so writing the dagboard again gives it back.
   */
  unresolved: string[];
}

/**
 * The file's text: JSON with every object's keys sorted, by UTF-16 code units as JSON
 * canonicalization (RFC 8785) sorts them, two-space indents and a final newline. The dagboard
 * leaves out default values, the fields the protos no longer have, which the gateway discards
 * too, and the values that change without the user changing the dagboard (`followsToday`).
 * Throws a DgbError when the dagboard isn't one, has no title, or names a published source's brick
 * at a version that isn't a commit's full hash, such as a tag.
 * @param file the dagboard and its metadata, with the edition's brick ids
 * @param ids the edition's brick ids
 */
export function writeDgb(file: DgbFile, ids: BrickIds): string {
  let dagboard: DagboardJson;
  try {
    const message = fromJson(DagboardSchema, file.dagboard as JsonValue, { ignoreUnknownFields: true });
    dagboard = toJson(DagboardSchema, message) as DagboardJson;
  } catch (err) {
    throw new DgbError('invalid', `the dagboard isn't one: ${messageOf(err)}`);
  }
  for (const node of Object.values(dagboard.dag?.nodes ?? {})) {
    const id = node.function?.functionId;
    if (id === undefined) continue;
    const ref = ids.reference(id);
    if (publishedReference(ref) !== undefined && gitReference(ref) === undefined) {
      throw new DgbError('invalid', `the dagboard names ${ref}, whose version isn't a commit's full hash: a git library's brick is pinned to its commit`);
    }
    node.function!.functionId = ref;
  }
  for (const widget of inputWidgets(dagboard)) {
    if (followsToday(widget)) delete dagboard.defaultValues?.[widget.id ?? 0];
  }
  if (dagboard.defaultValues && Object.keys(dagboard.defaultValues).length === 0) delete dagboard.defaultValues;

  const out: Record<string, unknown> = { format: DGB_FORMAT, title: file.title, dagboard };
  if (file.description) out.description = file.description;
  if (file.icon) out.icon = file.icon;
  if (file.tags?.length) out.tags = file.tags;
  const problems = schemaProblems(dgbSchema, out);
  if (problems.length > 0) {
    throw new DgbError('invalid', `the dagboard can't be written as ${DGB_FORMAT}: ${formatProblems(problems).join('; ')}`);
  }
  return `${canonicalJson(out)}\n`;
}

/**
 * The dagboard in a file, with its references mapped to the edition's brick ids. A date picker
 * that uses the current date gets today (`followsToday`). Throws a DgbError, with
 * reason `newer` for a format newer than this one, and `invalid` for anything else that isn't a
 * dgb/1 file, such as an unknown field.
 * @param text the file, as text or UTF-8 bytes
 * @param ids the edition's brick ids
 * @param options.now the current date, for date pickers that use it
 */
export function readDgb(text: string | Uint8Array, ids: BrickIds, options: { now?: Date } = {}): DgbRead {
  const { title, description, icon, tags, dagboard: json } = parseDgbFile(text);
  let dagboard: DagboardJson;
  try {
    dagboard = toJson(DagboardSchema, fromJson(DagboardSchema, json as JsonValue)) as DagboardJson;
  } catch (err) {
    throw new DgbError('invalid', `the file isn't a valid ${DGB_FORMAT} dagboard: ${messageOf(err)}`);
  }
  const unresolved = mapBrickIds(dagboard, ids);
  setTodaysDates(dagboard, options.now ?? new Date());
  return {
    title,
    ...(description !== undefined && { description }),
    ...(icon !== undefined && { icon }),
    ...(tags !== undefined && { tags }),
    dagboard,
    unresolved: [...unresolved].sort(),
  };
}

// The file as JSON, checked to be in this format and valid against its schema
function parseDgbFile(text: string | Uint8Array): DgbFile {
  let file: unknown;
  try {
    const source = typeof text === 'string' ? text.replace(/^\uFEFF/u, '') : new TextDecoder('utf-8', { fatal: true }).decode(text);
    file = JSON.parse(source);
  } catch (err) {
    throw new DgbError('invalid', `the file isn't JSON: ${messageOf(err)}`);
  }
  const format = isObject(file) ? file.format : undefined;
  const version = typeof format === 'string' ? /^dgb\/([1-9][0-9]*)$/u.exec(format)?.[1] : undefined;
  if (version === undefined) {
    throw new DgbError('invalid', `the file isn't a dagboard: it has no "format": "${DGB_FORMAT}"`);
  }
  if (Number(version) > 1) {
    throw new DgbError('newer', `the dagboard is in format ${String(format)}, which is newer than ${DGB_FORMAT}, the one this app reads: update the app to open it`);
  }
  const problems = schemaProblems(dgbSchema, file);
  if (problems.length > 0) {
    throw new DgbError('invalid', `the file isn't a valid ${DGB_FORMAT} dagboard: ${formatProblems(problems).join('; ')}`);
  }
  return file as DgbFile;
}

// Maps each function node's reference to the edition's brick id, in place, and gives the references it can't map
function mapBrickIds(dagboard: DagboardJson, ids: BrickIds): Set<string> {
  const unresolved = new Set<string>();
  for (const node of Object.values(dagboard.dag?.nodes ?? {})) {
    const ref = node.function?.functionId;
    if (ref === undefined) continue;
    const id = ids.id(ref);
    if (id === undefined) unresolved.add(ref);
    else node.function!.functionId = id;
  }
  return unresolved;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
