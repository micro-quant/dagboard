// The default library's versions, and the note on a dagboard built with an older one than the app's.

/** A dagboard, by the bucket it's in, as the object store has it, and its id. */
export interface LibraryNoteRequest {
  bucket: string;
  id: string;
}

/**
 * The default library a dagboard was built with, when it's older than the app's: the
 * version its bundle's runtime lock named when the app imported it, and the library bricks it uses
 * that the releases since changed or removed, from the releases' records the app ships. Versions are
 * the library's (parseLibraryVersion).
 */
export interface LibraryNote {
  /** The version the dagboard was built with, such as `2026.10.1` or `1.2.0`. */
  built: string;
  /** The app's. */
  app: string;
  /** The library bricks the dagboard uses whose code a release since changed, by id, `_root.lib/<library>/<module.path>`, in id order. */
  changed: string[];
  /** Those that a release since removed, which its nodes name though the app lacks them. */
  removed: string[];
  /**
   * Whether the app has the manifest of every release since `built`, so that `changed` and
   * `removed` list all of them. One built before the first release the app knows can't say.
   */
  complete: boolean;
  /** Where the notes of the app's release are, if the library says. */
  notes?: string;
}

/** A version of the default library: its scheme and its three numbers. */
export interface LibraryVersion {
  semver: boolean;
  numbers: [number, number, number];
}

const CALENDAR_VERSION = /^(\d{4})\.([1-9]|1[0-2])\.(0|[1-9]\d*)$/;
const SEMVER_VERSION = /^([1-9]\d{0,2})\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/**
 * A version of the default library, or undefined for one that isn't the library's, such
 * as the 0.1.0 of its packages before its releases: a calendar one, `YYYY.M.N`, up to
 * 2026.10.1, then semver, `X.Y.Z` from 1.0.0, with a major of at most three digits, so that it
 * can't read as a year.
 */
export function parseLibraryVersion(version: string): LibraryVersion | undefined {
  const calendar = CALENDAR_VERSION.exec(version);
  const match = calendar ?? SEMVER_VERSION.exec(version);
  return match === null ? undefined : { semver: calendar === null, numbers: [Number(match[1]), Number(match[2]), Number(match[3])] };
}

/**
 * Orders two of the library's versions: every calendar one before every semver one, as the
 * releases came, then by their numbers. Never PEP 440's order, in which 1.0.0 is before 2026.10.1.
 */
export function compareLibraryVersions(a: string, b: string): number {
  const [x, y] = [parseLibraryVersion(a)!, parseLibraryVersion(b)!];
  return Number(x.semver) - Number(y.semver) || x.numbers[0] - y.numbers[0] || x.numbers[1] - y.numbers[1] || x.numbers[2] - y.numbers[2];
}

/** A library version as its tag, `library/<tag version>`, spells it: `v` before a semver one, as `v1.0.0`. */
export function libraryTagVersion(version: string): string {
  return parseLibraryVersion(version)?.semver === true ? `v${version}` : version;
}
