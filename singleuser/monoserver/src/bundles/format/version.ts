// The format's version and the manifest's header, which every format version keeps, so that a
// bundle a newer app wrote is told from one this app reads before anything else of it is read.

import type { JsonValue } from '@bufbuild/protobuf';
import { PYPROJECT, SETTINGS_FILE } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { invalid, parseJson } from '../files.ts';
import { Fields } from './fields.ts';
import type { BundleHeader } from './types.ts';

/** The format version this edition writes, and the newest it reads. */
export const FORMAT_VERSION = 1;

/** The edition that writes bundles here. */
export const EDITION = 'single-user';

export const MANIFEST = 'manifest.json';

/**
 * The manifest of a bundle's files, as JSON. Throws INVALID_ARGUMENT for files without one, saying
 * what a backup has instead, and for a manifest that isn't JSON.
 */
export function manifestOf(files: Map<string, Uint8Array>): JsonValue {
  const manifest = files.get(MANIFEST);
  if (manifest === undefined) {
    // Neither a repo, which a backup is, nor a format 1 bundle: say what a backup has, and a
    // workspace in format 4
    throw invalid(
      `the zip has no ${PYPROJECT} at its top, as a backup that Export workspace writes has, nor a workspace's ${SETTINGS_FILE}, nor the ${MANIFEST} of an older bundle`,
    );
  }
  return parseJson(MANIFEST, manifest);
}

/**
 * A manifest's header, whatever its format version: its edition and build are empty when they
 * aren't strings. Throws INVALID_ARGUMENT for a manifest that isn't an object, or whose
 * formatVersion isn't a whole number from 1.
 */
export function header(manifest: JsonValue): BundleHeader {
  const fields = new Fields(manifest, MANIFEST);
  const formatVersion = fields.value('formatVersion');
  if (typeof formatVersion !== 'number' || !Number.isSafeInteger(formatVersion) || formatVersion < 1) {
    throw invalid(`${MANIFEST}: formatVersion must be a whole number from 1`);
  }
  const text = (name: string) => {
    const value = fields.value(name);
    return typeof value === 'string' ? value : '';
  };
  return { formatVersion, edition: text('edition'), build: text('build') };
}

/** Throws FAILED_PRECONDITION for a newer format version than this one. */
export function checkReadable(formatVersion: number): void {
  if (formatVersion > FORMAT_VERSION) {
    throw new RpcError(Code.FAILED_PRECONDITION, `the bundle has format version ${formatVersion}, and this app reads up to ${FORMAT_VERSION}`);
  }
}
