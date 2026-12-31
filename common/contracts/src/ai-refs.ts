// The refs that the AI's operations take and give: the model and MCP clients
// write and read the refs people see, `double`, `microquant/pyodide` or `acme/shared/math.sqrt`
// (refText in ./names.ts), and the services read stored ids. An engine maps an operation's
// arguments with storedArgs before it runs it, and its output with shownOutput after, so its runs
// keep the stored ids. The multi-user edition's ports do the same, as ai/README.md says. The
// stored ids still read, for older clients.
// The single-user edition's sources name their bricks `<namespace>/<module.path>` and their
// dagboards `mq.dagboard.Dagboard/_root/<namespace>/<id>`, and a published source's namespace is a
// repo's URI with slashes, such as `github.com/acme/rates`: the edition passes the namespaces, so
// that these refs reach the runs as the app keeps them, and are written `<namespace>/<…>` to the model.

import { DAGBOARD_TYPE, ROOT_ORG, refId, refOfText, refText, type Ref, type Viewer } from './names.ts';
import { gitReference } from './sources.ts';

/** Whom the refs are for: the viewer, and the sources their workspace has. */
export interface RefContext extends Viewer {
  /**
   * The namespaces of the single-user workspace's sources, the browser's `workspace` among them.
   * Their bricks and dagboards keep the ids the app gives them. None in the multi-user edition.
   */
  sources?: readonly string[];
}

type Args = Record<string, unknown>;
type Json = Record<string, unknown>;

/**
 * `args` with the refs they name as stored ids: `function_id`, `runtime` and `resource_id`, a
 * dagboard's function ids in `dagboard_json`, and the bricks in import_bundle's `map`. Throws an
 * Error, for the model, for a ref that names nothing. Arguments of the wrong type stay as they are,
 * for the run to refuse.
 */
export function storedArgs(name: string, args: Args, viewer: RefContext = {}): Args {
  const stored = { ...args };
  const { function_id: functionId, runtime, resource_id: resourceId, dagboard_json: dagboardJson, map } = args;
  if (typeof functionId === 'string' && functionId.trim() !== '') {
    stored.function_id = name === 'validate_function_syntax' ? storedSyntaxId(functionId, viewer) : storedId(functionId, 'function_id', viewer);
  }
  if (typeof runtime === 'string' && runtime.trim() !== '') {
    stored.runtime = storedRuntime(runtime, viewer);
  }
  if (typeof resourceId === 'string' && resourceId.trim() !== '') {
    stored.resource_id = storedDagboardId(resourceId, viewer);
  }
  if (typeof dagboardJson === 'string') {
    stored.dagboard_json = mapDagboardJson(dagboardJson, (id) => storedIdOr(id, viewer));
  }
  if (name === 'import_bundle' && Array.isArray(map)) {
    stored.map = map.map((step: unknown) =>
      isObject(step) && Array.isArray(step.bricks)
        ? { ...step, bricks: step.bricks.map((brick: unknown) => (typeof brick === 'string' ? storedIdOr(brick, viewer) : brick)) }
        : step,
    );
  }
  return stored;
}

/**
 * The output of the operation `name`, JSON, with the stored ids it names written as people see
 * them: the ids in `function_id`, `resource_id`, `functionId` and list_dagboards' `dagboards`, a
 * dagboard's function ids, get_dagboard's `brickCode` keys and `brickCodeLeftOut` bricks,
 * list_functions' keys, and each function's or environment's runtime as
 * `runtime` in place of its `runtimeEnvId`, `id` or `org`. Output that isn't a JSON object, and
 * ids that don't read, stay as they are.
 */
export function shownOutput(name: string, output: string, viewer: RefContext = {}): string {
  let json: unknown;
  try {
    json = JSON.parse(output);
  } catch {
    return output;
  }
  if (!isObject(json)) {
    return output;
  }
  const shown = (id: unknown): unknown => (typeof id === 'string' ? shownId(id, viewer) : id);
  const out: Json = { ...json };
  for (const key of ['function_id', 'resource_id', 'functionId']) {
    if (key in out) {
      out[key] = key === 'function_id' && name === 'validate_function_syntax' ? shownSyntaxId(out[key], viewer) : shown(out[key]);
    }
  }
  switch (name) {
    case 'list_dagboards':
      if (Array.isArray(out.dagboards)) out.dagboards = out.dagboards.map(shown);
      break;
    case 'get_dagboard':
      return JSON.stringify(shownBrickCode(mapDagboard(out, (id) => shownId(id, viewer)), viewer));
    case 'list_functions':
      if (isObject(out.items)) {
        out.items = Object.fromEntries(Object.entries(out.items).map(([id, metadata]) => [shownId(id, viewer), shownMetadata(metadata, viewer)]));
      }
      break;
    case 'get_function':
      if ('metadata' in out) out.metadata = shownMetadata(out.metadata, viewer);
      break;
    case 'list_runtime_environments':
      if (Array.isArray(out.items)) {
        out.items = out.items.map((item: unknown) => {
          if (!isObject(item) || !isObject(item.id)) return item;
          const { id, ...rest } = item;
          return { runtime: shownRuntime(id, viewer), ...rest };
        });
      }
      break;
  }
  return JSON.stringify(out);
}

// The stored id of a function that `text` names, or an Error that says which argument
function storedId(text: string, what: string, viewer: RefContext): string {
  return keptBrickId(text, viewer) ?? refId(refOf(text, 'function', what, viewer));
}

// The stored id of a function that `text` names, or `text` itself, for the run to refuse
function storedIdOr(text: string, viewer: RefContext): string {
  const kept = keptBrickId(text, viewer);
  if (kept !== undefined) {
    return kept;
  }
  try {
    return refId(refOfText(text, 'function', viewer));
  } catch {
    return text;
  }
}

// A brick's id that stays as it is: a source's, `<namespace>/<module.path>`, or a git library's
// brick pinned to a commit, `<repo>@<commit>/<path>`
function keptBrickId(text: string, viewer: RefContext): string | undefined {
  const id = text.trim();
  return inSource(id, viewer) !== undefined || gitReference(id) !== undefined ? id : undefined;
}

// A dagboard's stored id: a source's `<namespace>/<id>` in the root org's bucket of its namespace
function storedDagboardId(text: string, viewer: RefContext): string {
  const trimmed = text.trim();
  const source = inSource(trimmed, viewer);
  return source !== undefined ? `${DAGBOARD_TYPE}/${ROOT_ORG}/${trimmed}` : refId(refOf(trimmed, 'dagboard', 'resource_id', viewer));
}

// A source's dagboard's stored id, `mq.dagboard.Dagboard/_root/<namespace>/<id>`, as the model
// reads it, `<namespace>/<id>`, or undefined for any other id
function sourceDagboard(id: string, viewer: RefContext): string | undefined {
  const prefix = `${DAGBOARD_TYPE}/${ROOT_ORG}/`;
  if (!id.startsWith(prefix)) {
    return undefined;
  }
  const rest = id.slice(prefix.length);
  return inSource(rest, viewer) === undefined ? undefined : rest;
}

// The namespace of `text`, `<namespace>/<name>` with a name that has no `/`, when it's one of the
// workspace's sources', or undefined
function inSource(text: string, { sources = [] }: RefContext): string | undefined {
  const slash = text.lastIndexOf('/');
  if (slash <= 0 || slash === text.length - 1) {
    return undefined;
  }
  const namespace = text.slice(0, slash);
  return sources.includes(namespace) ? namespace : undefined;
}

function refOf(text: string, kind: Ref['kind'], what: string, viewer: RefContext): Ref {
  try {
    return refOfText(text.trim(), kind, viewer);
  } catch (err) {
    throw new Error(`${what}: ${(err as Error).message}`, { cause: err });
  }
}

// A runtime's stored id, `<org>.<bucket>/<name>`, which has no environment
function storedRuntime(text: string, viewer: RefContext): string {
  const ref = refOf(text, 'function', 'runtime', viewer);
  if (ref.environment !== undefined) {
    throw new Error(`runtime: ${JSON.stringify(text)} names a brick, not a runtime environment`);
  }
  return `${ref.org}.${ref.bucket}/${ref.name}`;
}

// validate_function_syntax's id: a runtime, a slash, and the function's name or nothing
function storedSyntaxId(text: string, viewer: RefContext): string {
  const at = text.lastIndexOf('/');
  if (at < 0) {
    throw new Error(`function_id: ${JSON.stringify(text)} isn't a runtime, a slash and the function's name, such as microquant/pyodide/double`);
  }
  return `${storedRuntime(text.slice(0, at), viewer)}/${text.slice(at + 1)}`;
}

function shownSyntaxId(id: unknown, viewer: RefContext): unknown {
  const at = typeof id === 'string' ? id.lastIndexOf('/') : -1;
  return typeof id === 'string' && at >= 0 ? `${shownId(id.slice(0, at), viewer)}/${id.slice(at + 1)}` : id;
}

function shownId(id: string, viewer: RefContext): string {
  const source = sourceDagboard(id, viewer);
  if (source !== undefined) {
    return source;
  }
  try {
    return refText(id, viewer);
  } catch {
    return id;
  }
}

const shownRuntime = (id: Json, viewer: RefContext): unknown =>
  typeof id.org === 'string' && typeof id.bucket === 'string' && typeof id.name === 'string'
    ? shownId(`${id.org}.${id.bucket}/${id.name}`, viewer)
    : id;

// A function's metadata with its runtime as `runtime`, without its runtimeEnvId or its org
function shownMetadata(metadata: unknown, viewer: RefContext): unknown {
  if (!isObject(metadata) || !isObject(metadata.runtimeEnvId)) return metadata;
  const shown: Json = { ...metadata, runtime: shownRuntime(metadata.runtimeEnvId, viewer) };
  delete shown.runtimeEnvId;
  delete shown.org;
  return shown;
}

// A dagboard's JSON with each function node's id mapped, or the JSON as it is when it doesn't parse
function mapDagboardJson(text: string, map: (id: string) => string): string {
  let dagboard: unknown;
  try {
    dagboard = JSON.parse(text);
  } catch {
    return text;
  }
  return isObject(dagboard) ? JSON.stringify(mapDagboard(dagboard, map)) : text;
}

function mapDagboard(dagboard: Json, map: (id: string) => string): Json {
  const { dag } = dagboard;
  if (!isObject(dag) || !isObject(dag.nodes)) return dagboard;
  const nodes = Object.fromEntries(
    Object.entries(dag.nodes).map(([key, node]) => {
      if (!isObject(node) || !isObject(node.function)) return [key, node];
      const fn = { ...node.function };
      for (const field of ['functionId', 'function_id']) {
        if (typeof fn[field] === 'string' && fn[field] !== '') fn[field] = map(fn[field]);
      }
      return [key, { ...node, function: fn }];
    }),
  );
  return { ...dagboard, dag: { ...dag, nodes } };
}

// get_dagboard's answer with its bricks' code, which with_code adds beside the dagboard's fields,
// by the refs people see: brickCode's keys and brickCodeLeftOut's bricks. An answer without them
// stays as it is
function shownBrickCode(answer: Json, viewer: RefContext): Json {
  const { brickCode, brickCodeLeftOut } = answer;
  if (!isObject(brickCode) && !isObject(brickCodeLeftOut)) return answer;
  const shown: Json = { ...answer };
  if (isObject(brickCode)) {
    shown.brickCode = Object.fromEntries(Object.entries(brickCode).map(([id, entry]) => [shownId(id, viewer), entry]));
  }
  if (isObject(brickCodeLeftOut) && Array.isArray(brickCodeLeftOut.bricks)) {
    shown.brickCodeLeftOut = { ...brickCodeLeftOut, bricks: brickCodeLeftOut.bricks.map((id: unknown) => (typeof id === 'string' ? shownId(id, viewer) : id)) };
  }
  return shown;
}

const isObject = (value: unknown): value is Json => value !== null && typeof value === 'object' && !Array.isArray(value);

