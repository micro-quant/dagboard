// What a push of the workspace changes on a branch, and whether the branch moved since the
// workspace's last push to it.

import { blobSha } from './blobs.ts';
import type { Push } from './push.ts';

/** The file whose presence says that a branch holds a workspace (../repo.ts). */
const LOCK = '.dagboard/lock.json';

// The files to write, as the branch's blobs differ, and the files of the workspace's own folders to delete
export async function changesOf(push: Push, blobs: Map<string, string>): Promise<{ put: [string, Uint8Array][]; removed: string[] }> {
  const put: [string, Uint8Array][] = [];
  for (const [path, bytes] of [...push.files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (blobs.get(path) !== (await blobSha(bytes))) {
      put.push([path, bytes]);
    }
  }
  const removed = [...blobs.keys()].filter((path) => push.owned(path) && !push.files.has(path)).sort();
  return { put, removed };
}

// The messages of the commits the branch has had since the workspace's last push, oldest first,
// when it moved since, or none when it has a workspace this one never pushed; undefined when the
// push may go on top of it
export async function movedSince(
  push: Push, blobs: Map<string, string>, head: string, commitsSince: (last: string) => Promise<string[]>,
): Promise<string[] | undefined> {
  if (push.onTop) {
    return undefined;
  }
  if (push.last === undefined) {
    return blobs.has(LOCK) ? [] : undefined;
  }
  return push.last === head ? undefined : commitsSince(push.last);
}
