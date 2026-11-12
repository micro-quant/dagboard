// Which of the two formats a repo's files are in, and what they say of its library, so a reader of
// a repo's files finds its library's package, its settings and what it declares the same way in
// either: format 3's `pyproject.toml` and `<library>/`, or format 4's settings.json, pyenv.json and
// `logicbricks/python/<library>/` (@microquant/contracts/repo-layout's readLayout). A brick's
// module path is its path in the package's folder in both, so its id is the same.
//
// The app reads format 4 and writes format 3. A repo is format 4 when its lock says so or it has
// one of format 4's own files: settings.json, pyenv.json, renv.json or anything in `logicbricks/`.
// One with neither format's own files reads as it did before format 4: it needs its
// `pyproject.toml`, since the app would write format 3 into it.

import {
  detectFormat, LOCK_FILE, NewerFormatError, PYENV_FILE, readLayout, RENV_FILE, SETTINGS_FILE, type LayoutTexts, type ReadLayout,
} from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { invalid } from '../files.ts';
import { decode, layoutError } from './encoding.ts';
import { readPyproject } from './library.ts';
import { PYPROJECT } from './paths.ts';

/** The format version of the repo layout that this edition writes. */
export const REPO_FORMAT = 3;

/** The newest format version of the repo layout that this edition reads: format 4, which it doesn't write yet. */
export const READ_FORMAT = 4;

/** A repo's layout as its files say it, in either format (readLayout), without what told the format. */
export type RepoLayout = Omit<ReadLayout, 'by'>;

/** The files at a repo's top that say what it is, any of which a workspace's repo has: `pyproject.toml`, and format 4's own. */
export const MARKER_FILES: readonly string[] = [PYPROJECT, SETTINGS_FILE, PYENV_FILE, RENV_FILE];

/** The files whose texts a repo's layout is read from, those it has: the lock and MARKER_FILES. */
export const LAYOUT_PATHS: readonly string[] = [LOCK_FILE, ...MARKER_FILES];

/**
 * Why the app writes nothing in format 4 to `what`, a place or the workspace it keeps, until a
 * release that writes the format: it would write format 3's files beside format 4's, which a
 * reader of format 4 wouldn't read.
 */
export const format4Unwritten = (what: string): string => `${what} is in workspace format 4, which this release of the app reads but doesn't write yet`;

/**
 * Whether files, by their paths and the lock's text where they have one, are in format 4 by its
 * own files or its lock, as the app reads them. A lock's text it can't read says nothing of it.
 */
export function isFormat4(paths: Iterable<string>, lock?: string): boolean {
  const detected = detectFormat(paths, lock === undefined ? {} : { lock });
  return detected.format === 4 && (detected.by === 'lock' || detected.by === 'format 4 files');
}

/** A lock's text, for its format alone: bytes that aren't UTF-8 read as they can, and the lock's reader says what's wrong with them. */
export const lockText = (bytes: Uint8Array | undefined): string | undefined => (bytes === undefined ? undefined : new TextDecoder().decode(bytes));

/**
 * What a repo's files say of its layout, from their paths and the texts of the LAYOUT_PATHS among
 * them. Throws FAILED_PRECONDITION for a lock of a newer format than READ_FORMAT, and
 * INVALID_ARGUMENT for format 4's files that the format refuses, and for a repo not in format 4
 * that has no `pyproject.toml`, or one that names no library.
 */
export function repoLayout(paths: Iterable<string>, texts: LayoutTexts): RepoLayout {
  const listed = [...paths];
  const detected = detectFormat(listed, texts.lock === undefined ? {} : { lock: texts.lock });
  if (detected.format === 'newer') {
    throw newerFormat(detected.lockFormat);
  }
  if (detected.format === 4 && (detected.by === 'lock' || detected.by === 'format 4 files')) {
    try {
      const layout: Partial<ReadLayout> = layoutError(() => readLayout(listed, texts));
      delete layout.by;
      return layout as RepoLayout;
    } catch (err) {
      throw err instanceof NewerFormatError ? new RpcError(Code.FAILED_PRECONDITION, err.message) : err;
    }
  }
  if (texts.pyproject === undefined || !listed.includes(PYPROJECT)) {
    throw invalid(`the repo has no ${PYPROJECT}`);
  }
  const library = readPyproject(texts.pyproject);
  return { format: 3, library, names: { python: library.name }, folder: `${library.name}/`, pyenv: layoutError(() => pyenvOf(texts.pyproject!)), declarations: [PYPROJECT] };
}

// What a format-3 pyproject.toml declares, in pyenv.json's terms
function pyenvOf(pyproject: string): RepoLayout['pyenv'] {
  return readLayout([PYPROJECT], { pyproject }).pyenv;
}

/** The layout of a repo's files, by path (repoLayout), each of LAYOUT_PATHS read as UTF-8 text. Throws as repoLayout does, and INVALID_ARGUMENT for one that isn't UTF-8. */
export function layoutOf(files: ReadonlyMap<string, Uint8Array>): RepoLayout {
  return repoLayout(files.keys(), layoutTexts((path) => files.get(path)));
}

/** The texts of the LAYOUT_PATHS that `read` gives. Throws INVALID_ARGUMENT for one but the lock that isn't UTF-8. */
export function layoutTexts(read: (path: string) => Uint8Array | undefined): LayoutTexts {
  const text = (path: string) => {
    const bytes = read(path);
    return bytes === undefined ? undefined : decode(path, bytes);
  };
  const [lock, pyproject, settings, pyenv, renv] = [lockText(read(LOCK_FILE)), text(PYPROJECT), text(SETTINGS_FILE), text(PYENV_FILE), text(RENV_FILE)];
  return {
    ...(lock !== undefined && { lock }), ...(pyproject !== undefined && { pyproject }), ...(settings !== undefined && { settings }),
    ...(pyenv !== undefined && { pyenv }), ...(renv !== undefined && { renv }),
  };
}

/** The refusal of a workspace of a newer format than READ_FORMAT, as a newer release of the app writes it. */
export const newerFormat = (format: number): RpcError =>
  new RpcError(Code.FAILED_PRECONDITION, `the workspace has format version ${format}, and this app reads up to ${READ_FORMAT}`);

/** The file that names a layout's library: its `pyproject.toml`, or format 4's settings.json. */
export const libraryFile = (layout: Pick<RepoLayout, 'format'>): string => (layout.format === 3 ? PYPROJECT : SETTINGS_FILE);
