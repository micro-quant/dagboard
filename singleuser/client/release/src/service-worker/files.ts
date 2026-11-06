// A release's files as the precache fetches them: the key that finds a copy of a file in a ready
// release's cache, which may hold it under another name, and the URLs and options a file
// downloads with, an external one from its folder's fallback where the first folder fails.

import { isExternal, type ReleaseFile } from '../protocol.ts';

/** The extension of a file's name, with its dot, or '' for none. */
export function extension(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return name.includes('.') ? name.slice(name.lastIndexOf('.')) : '';
}

/**
 * What a copy of a file is found by: its hash and its extension, since a copy keeps the headers
 * it was cached with, such as its type, which follows the extension.
 */
export const copyKey = (file: ReleaseFile): string => `${file.sha256} ${extension(file.path)}`;

/**
 * Where a file at `url` downloads from, in order: its own URL, then, for an external file under a
 * folder that `fallbacks` names, the same file under that folder's fallback.
 */
export function downloadSources(url: string, fallbacks: Record<string, string>): string[] {
  const folder = isExternal(url) ? Object.keys(fallbacks).find((from) => url.startsWith(from)) : undefined;
  return folder === undefined ? [url] : [url, fallbacks[folder] + url.slice(folder.length)];
}

/**
 * How a file downloads from `source`: a hashed name may come from the HTTP cache, as the page's
 * own files do on a first visit, and the rest revalidate. An https source comes in CORS mode,
 * which the app's own origin allows too, so that another origin's body can be read and checked.
 */
export function downloadInit(file: ReleaseFile, source: string): RequestInit {
  return { cache: file.immutable ? 'default' : 'no-cache', ...(isExternal(source) && { mode: 'cors' }) };
}
