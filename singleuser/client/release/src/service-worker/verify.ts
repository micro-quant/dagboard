// The check of a downloaded file against release.json, which every file the Service Worker
// caches from the network passes.

import type { ReleaseFile } from '../protocol.ts';

/** Reads a response's body and checks it against release.json, giving a response to cache. */
export async function verified(file: ReleaseFile, response: Response): Promise<Response> {
  const body = await response.arrayBuffer();
  if (body.byteLength !== file.size || (await sha256(body)) !== file.sha256) {
    throw new Error(`${file.path} isn't the file release.json lists`);
  }
  // The body is decoded already
  const headers = new Headers(response.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  return new Response(body, { status: 200, headers });
}

/** The SHA-256 of `body`, in lower-case hex. */
export async function sha256(body: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
