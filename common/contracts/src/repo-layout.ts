// The single-user workspace's repo layout, as far as more than the app writes it: where a
// dagboard's `.dgb` file and a workspace brick's `.py` file go, and the `pyproject.toml` that names
// the workspace's library. The app's bundles and folder syncs write the whole layout
// (singleuser/monoserver's bundles/repo.ts), and the account service's hosted MCP endpoint writes a
// dagboard and its bricks into the subscriber's workspace on their account, so both name
// the files the same way. Errors are RepoLayoutErrors, which the app answers as INVALID_ARGUMENT.
// The lock, `.dagboard/lock.json`, keeps the git libraries' commits the dagboards pin, the
// one commit of each library that the dagboards' files name by the library alone, and the
// release of the managed Python environment the workspace runs on.

// The declarations are in repo-layout/, one module per area, and re-exported here: the
// dagboards' and bricks' files, their names and paths, in paths.ts; RepoLayoutError in errors.ts;
// the lock's pinned commits in lock.ts; the `pyproject.toml` and the library it names in
// pyproject.ts; the managed Python environment's releases in environment.ts; and the little TOML
// that pyproject.ts reads in toml.ts, which nothing outside the folder uses.

export {
  brickOfPath, brickPath, DAGBOARDS_FOLDER, DGB_EXTENSION, dgbPath, fileName, modulePath, RESULTS_EXTENSION, resultsPath, SAMPLES_INDEX,
  titleOfDgbName,
} from './repo-layout/paths.ts';
export { RepoLayoutError } from './repo-layout/errors.ts';
export {
  packedPin, pinnedCommitsJson, readPinnedCommits, withLibraries, type PackedCommit, type PinnedCommit,
} from './repo-layout/lock.ts';
export {
  hasBricksTable, PYPROJECT, pyprojectText, readPyproject, withLibraryName, type PyprojectLibrary,
} from './repo-layout/pyproject.ts';
export { compareEnvironmentReleases, isEnvironmentRelease, newestEnvironmentRelease } from './repo-layout/environment.ts';
