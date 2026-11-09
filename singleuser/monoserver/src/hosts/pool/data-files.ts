// The data files a worker gets before a brick runs, with PutDataFiles: those of the brick's files
// the worker lacks, or has other bytes of, by their digest, and the removal of those the brick
// doesn't name, so a brick sees the files it names and no others, such as a draft's. Until the
// worker answers, it may or may not have them, so a put that fails leaves them to send or remove
// again for the next brick.

import type { Client } from '@microquant/contracts/rpc';
import { PUT_DATA_FILES, type DataFiles } from '@microquant/contracts/runtime-worker';
import type { BrickFile } from '../host.ts';

/** What a worker gets before a brick runs: the files it lacks, and the paths it removes. */
interface DataFilesPut {
  lacking: BrickFile[];
  remove: string[];
}

/**
 * What a worker that has `have`, the digest of each file by path, gets for a brick that reads
 * `files`: those it lacks or has other bytes of, and the removal of the others.
 */
export function dataFilesPut(have: ReadonlyMap<string, string>, files: readonly BrickFile[]): DataFilesPut {
  const named = new Set(files.map(({ path }) => path));
  const lacking = files.filter(({ path, digest }) => have.get(path) !== digest);
  const remove = [...have.keys()].filter((path) => !named.has(path));
  return { lacking, remove };
}

/** Whether the worker needs a PutDataFiles at all. */
export function changesFiles(put: DataFilesPut): boolean {
  return put.lacking.length > 0 || put.remove.length > 0;
}

/** PutDataFiles's request for the put. */
export function putRequest(put: DataFilesPut): DataFiles {
  return { files: put.lacking.map(({ path, bytes }) => ({ path, data: bytes })), remove: put.remove };
}

/** Marks each file the put sends or removes as one the worker may have, while it's out. */
export function markSending(have: Map<string, string>, put: DataFilesPut): void {
  [...put.lacking.map(({ path }) => path), ...put.remove].forEach((path) => have.set(path, ''));
}

/** Marks the put done: the files removed are gone, and the files sent are there with their digests. */
export function markSent(have: Map<string, string>, put: DataFilesPut): void {
  put.remove.forEach((path) => have.delete(path));
  put.lacking.forEach(({ path, digest }) => have.set(path, digest));
}

/**
 * Gives a worker, over `client`, the files of `files` it lacks and removes the others it has, as
 * `have` keeps them: settles once it has them, or is undefined where it has them already, so the
 * brick starts at once. The files the put sends or removes stay ones the worker may have until it
 * answers, so a put that fails leaves them to send or remove again.
 */
export function putDataFiles(client: Pick<Client, 'unary'>, have: Map<string, string>, files: readonly BrickFile[]): Promise<void> | undefined {
  const put = dataFilesPut(have, files);
  if (!changesFiles(put)) {
    return undefined;
  }
  markSending(have, put);
  return client.unary(PUT_DATA_FILES, putRequest(put)).then(() => markSent(have, put));
}
