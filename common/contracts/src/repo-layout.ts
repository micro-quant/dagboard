// The single-user workspace's repo layout, as far as more than the app writes it: where a
// dagboard's `.dgb` file and a workspace brick's `.py` file go, and the `pyproject.toml` that names
// the workspace's library. The app's bundles and folder syncs write the whole layout
// (singleuser/monoserver's bundles/repo.ts), and the account service's hosted MCP endpoint writes a
// dagboard and its bricks into the subscriber's workspace on their account, so both name
// the files the same way. Errors are RepoLayoutErrors, which the app answers as INVALID_ARGUMENT.
// The lock, `.dagboard/lock.json`, keeps the git libraries' commits the dagboards pin, the
// one commit of each library that the dagboards' files name by the library alone, and the
// release of the managed Python environment the workspace runs on.

//
// Workspace format 4 keeps the workspace's settings in `settings.json`, what its libraries need of
// the environment in `pyenv.json` and `renv.json`, and their code in `logicbricks/python/<library>/`
// and `logicbricks/r/<library>/`, in place of format 3's `pyproject.toml`, `.dagboard/settings/`
// and `<library>/` at the root. Its names and readers are here, with the detection of a listing's
// format and the layout that finds each part of a workspace in either format; the JSON Schemas of
// its three files are in this package's `schemas/` folder.

// The declarations are in repo-layout/, one module per area, and re-exported here: the
// dagboards' and bricks' files, their names and paths, in paths.ts; RepoLayoutError and
// NewerFormatError in errors.ts; the lock's pinned commits in lock.ts; the `pyproject.toml` and the
// library it names in pyproject.ts; the managed Python environment's releases in environment.ts;
// a new workspace's library name, from its place's, in library-name.ts;
// format 4's names and the reader its JSON files share in format.ts; settings.json in settings.ts;
// pyenv.json, and the same declaration from a `pyproject.toml`, in pyenv.ts; renv.json, and the
// same from a DESCRIPTION, in renv.ts; the version floors those two declare, beside an
// environment's versions, in floors.ts; the detection of a listing's format, a workspace's layout,
// and readLayout, which reads its library, settings and declarations in either format, in
// layout.ts; and the little TOML that pyproject.ts reads in toml.ts, which nothing outside the
// folder uses.

export {
  brickOfPath, brickPath, DAGBOARDS_FOLDER, DGB_EXTENSION, dgbPath, fileName, modulePath, RESULTS_EXTENSION, resultsPath, SAMPLES_INDEX,
  titleOfDgbName,
} from './repo-layout/paths.ts';
export { NewerFormatError, RepoLayoutError } from './repo-layout/errors.ts';
export {
  packedPin, pinnedCommitsJson, readPinnedCommits, withLibraries, type PackedCommit, type PinnedCommit,
} from './repo-layout/lock.ts';
export {
  hasBricksTable, PYPROJECT, pyprojectText, readPyproject, withLibraryName, type PyprojectLibrary,
} from './repo-layout/pyproject.ts';
export { compareEnvironmentReleases, isEnvironmentRelease, newestEnvironmentRelease } from './repo-layout/environment.ts';
export {
  APP_FOLDER, DATA_FOLDER, DATABRICKS_FOLDER, LOCK_FILE, LOGICBRICKS_FOLDER, PYENV_FILE, PYTHON_BRICKS_FOLDER, pythonBrickPath, pythonLibraryFolder,
  R_BRICKS_FOLDER, readFormatFile, RENV_FILE, rLibraryFolder, SETTINGS_FILE, WIDGETS_FOLDER, WORKSPACE_FOLDERS, WORKSPACE_FORMAT,
} from './repo-layout/format.ts';
export { isPackageName, libraryNameFor, NEW_WORKSPACE_LIBRARY, UNNAMED_LIBRARY } from './repo-layout/library-name.ts';
export { DEFAULT_PYTHON_LIBRARY, libraryNames, readSettings, settingsSchema, type WorkspaceSettings } from './repo-layout/settings.ts';
export {
  dependencyFloors, normalizedPackageName, pyenvSchema, pyprojectEnvironment, readPyenv, type PyprojectEnvironment, type PythonEnvironment,
} from './repo-layout/pyenv.ts';
export {
  compareFloors, comparePythonVersions, compareRPackageVersions, meetsFloor, type FloorLanguage, type UnmetFloor,
} from './repo-layout/floors.ts';
export { R_BASE_PACKAGES, readRenv, renvOfRequirements, renvSchema, type DescriptionRequirement, type REnvironment } from './repo-layout/renv.ts';
export {
  detectFormat, DETECTION_FILES, FORMAT3_R_FOLDER, FORMAT3_SETTINGS_FILES, LAYOUT_FILES, readLayout, workspaceLayout, type DetectedFormat, type FormatEvidence,
  type LayoutFile, type LayoutTexts, type ReadLayout, type RLibraryLayout, type WorkspaceLayout,
} from './repo-layout/layout.ts';
