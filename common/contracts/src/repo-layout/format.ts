// Workspace format 4's names: the files and folders of a workspace kept in a folder or a repo,
// where its libraries' code goes, and the reader that the format's JSON files share.
//
//   settings.json                    the workspace's settings: format, name, version, library names, appearance, …
//   pyenv.json                       what the Python library needs of the environment: release, Python, packages
//   renv.json                        what the R library needs of the environment: release, R, packages
//   dagboards/<title>.dgb            each dagboard, with <title>.results.json, and index.json in a library repo
//   logicbricks/python/<library>/    the Python library's import package, named after settings.json's library.python
//   logicbricks/r/<library>/         the R library, an R package (DESCRIPTION, NAMESPACE, R/, inst/bricks/)
//   databricks/                      reserved: kept by every save, and otherwise ignored
//   widgets/<type>/                  each widget's widget.json, script and stylesheet
//   data/<path>                      data files, kept as bytes
//   .dagboard/                       the app's own files: the lock, the bricks' metadata, snapshots, git objects
//
// Every file is optional, so an empty folder is an empty workspace. Other files, such as a
// README.md or a user's own pyproject.toml, are kept and ignored. Each of the three JSON files
// has a JSON Schema in this package's schemas/ folder and `"format": 4`, the version of the whole
// layout, as the lock's `format` is: a file of a newer format is refused with NewerFormatError,
// and keys a reader doesn't know stay in the object it reads, so a rewrite keeps them.

import { schemaProblems, type JsonSchema, type SchemaProblem } from '../json-schema.ts';
import { DAGBOARDS_FOLDER, modulePath } from './paths.ts';
import { NewerFormatError, RepoLayoutError } from './errors.ts';

/** The version of the layout these names are, which its JSON files and its lock carry as `format`. */
export const WORKSPACE_FORMAT = 4;

/** The workspace's settings. */
export const SETTINGS_FILE = 'settings.json';
/** What the workspace's Python library needs of the environment. */
export const PYENV_FILE = 'pyenv.json';
/** What the workspace's R library needs of the environment. */
export const RENV_FILE = 'renv.json';

/** The folder of the libraries' code, one folder per language. */
export const LOGICBRICKS_FOLDER = 'logicbricks';
/** The folder of the Python library's import package. */
export const PYTHON_BRICKS_FOLDER = `${LOGICBRICKS_FOLDER}/python`;
/** The folder of the R library's package. */
export const R_BRICKS_FOLDER = `${LOGICBRICKS_FOLDER}/r`;
/** Reserved for data bricks: every save keeps its files, and the app reads none of them. */
export const DATABRICKS_FOLDER = 'databricks';
/** The folder of the widgets, each in `widgets/<type>/`. */
export const WIDGETS_FOLDER = 'widgets';
/** The folder of the data files. */
export const DATA_FOLDER = 'data';
/** The folder of the app's own files. */
export const APP_FOLDER = '.dagboard';
/** The lock, as format 3 has it, with `"format": 4`. */
export const LOCK_FILE = `${APP_FOLDER}/lock.json`;

/** The folders whose files are the workspace's, the same in formats 3 and 4. */
export const WORKSPACE_FOLDERS: readonly string[] = [DAGBOARDS_FOLDER, WIDGETS_FOLDER, DATA_FOLDER, APP_FOLDER];

/** The folder of the Python library `library`, with its `/`: `logicbricks/python/<library>/`. */
export const pythonLibraryFolder = (library: string): string => `${PYTHON_BRICKS_FOLDER}/${library}/`;
/** The folder of the R library `library`, with its `/`: `logicbricks/r/<library>/`. */
export const rLibraryFolder = (library: string): string => `${R_BRICKS_FOLDER}/${library}/`;
/**
 * The path of the Python library `library`'s brick `name`, its module path as folders in the
 * library's package, so `txt.uppercase` is `logicbricks/python/<library>/txt/uppercase.py`. Throws a
 * RepoLayoutError for a name no file can hold, as modulePath does.
 */
export const pythonBrickPath = (library: string, name: string): string => `${pythonLibraryFolder(library)}${modulePath(name)}.py`;

/**
 * One of the format's JSON files, as the object it holds, once its `format` and its schema accept
 * it: keys the schema doesn't name stay in it. Throws NewerFormatError for a whole number above
 * WORKSPACE_FORMAT, and a RepoLayoutError for bytes that aren't UTF-8 JSON, a value that isn't an
 * object, and any problem with the schema, each with the file's path.
 * @param file the file's path, for the messages, such as `settings.json`
 * @param content the file's text or bytes
 * @param schema the file's JSON Schema
 */
export function readFormatFile(file: string, content: string | Uint8Array, schema: JsonSchema): Record<string, unknown> {
  let json: unknown;
  try {
    json = JSON.parse(typeof content === 'string' ? content : new TextDecoder('utf-8', { fatal: true }).decode(content));
  } catch (err) {
    throw new RepoLayoutError(`${file} isn't JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new RepoLayoutError(`${file} must hold a JSON object`);
  }
  const value = json as Record<string, unknown>;
  // A newer format is told first, since its other keys may be what that format means by them
  if (typeof value.format === 'number' && Number.isSafeInteger(value.format) && value.format > WORKSPACE_FORMAT) {
    throw new NewerFormatError(file, value.format, WORKSPACE_FORMAT);
  }
  const problems = [...schemaProblems(schema, value), ...propertyNameProblems(schema, value, '')];
  if (problems.length > 0) {
    throw new RepoLayoutError(`${file}: ${problems.map((p) => `${p.path || '/'}: ${p.message}`).join('; ')}`);
  }
  return value;
}

/**
 * The problems with an object's keys that a schema's `propertyNames` finds, in the schema and in
 * its `properties`, which the package's validator leaves to its callers: it checks values, and a
 * widget's value schema has no use for the keyword.
 */
function propertyNameProblems(schema: JsonSchema, value: unknown, path: string): SchemaProblem[] {
  if (typeof schema !== 'object' || typeof value !== 'object' || value === null || Array.isArray(value)) {
    return [];
  }
  const problems: SchemaProblem[] = [];
  const names = schema.propertyNames as JsonSchema | undefined;
  for (const [key, sub] of Object.entries(value)) {
    const at = `${path}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`;
    if (names !== undefined && schemaProblems(names, key).length > 0) {
      problems.push({ path: at, keyword: 'propertyNames', message: `${JSON.stringify(key)} isn't a name this file takes` });
    }
    const properties = schema.properties as Record<string, JsonSchema> | undefined;
    if (properties !== undefined && Object.hasOwn(properties, key)) {
      problems.push(...propertyNameProblems(properties[key]!, sub, at));
    }
  }
  return problems;
}
