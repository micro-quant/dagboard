// The SHA-1 git names a file's bytes by, as a blob, to tell whether a folder's file is the one
// committed: as it is, or with its lines' CRLF as LF, as git's autocrlf checks a file out on Windows.

import { hex } from '../../../bytes.ts';

/** The SHA-1 git names `bytes` by, as a blob. */
export async function blobId(bytes: Uint8Array): Promise<string> {
  const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const whole = new Uint8Array(header.length + bytes.length);
  whole.set(header);
  whole.set(bytes, header.length);
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-1', whole)));
}

/** Whether `bytes` are the blob `id`, or are it with their lines' CRLF as LF, as git's autocrlf checks them out on Windows. */
export async function isBlob(bytes: Uint8Array, id: string): Promise<boolean> {
  if ((await blobId(bytes)) === id) {
    return true;
  }
  const lf = bytes.filter((byte, i) => !(byte === 0x0d && bytes[i + 1] === 0x0a));
  return lf.length !== bytes.length && (await blobId(lf)) === id;
}
