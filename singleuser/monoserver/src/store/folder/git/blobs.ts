// Whether a folder's file is the one committed: as it is, or with its lines' CRLF as LF, as git's
// autocrlf checks a file out on Windows.

import { blobSha } from '../../../bundles/git-push/blobs.ts';

/** Whether `bytes` are the blob `id`, or are it with their lines' CRLF as LF, as git's autocrlf checks them out on Windows. */
export async function isBlob(bytes: Uint8Array, id: string): Promise<boolean> {
  if ((await blobSha(bytes)) === id) {
    return true;
  }
  const lf = bytes.filter((byte, i) => !(byte === 0x0d && bytes[i + 1] === 0x0a));
  return lf.length !== bytes.length && (await blobSha(lf)) === id;
}
