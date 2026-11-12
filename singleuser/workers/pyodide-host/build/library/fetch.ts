// Fetching the pinned releases' source archives from their public download URLs into the cache
// that the release kind reads them from (npm run fetch:libraries).

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { cachedArchive, DEFAULT_SOURCES_CACHE, DEFAULT_SOURCES_FILE, type PinnedArchive, readPins, sha256Of, SOURCE_ARCHIVE } from './sources.ts';

/** The release's public download URL of `archive`'s source.zip, on GitHub, which serves it without a token. */
export function sourceArchiveUrl(archive: Pick<PinnedArchive, 'name' | 'repo' | 'ref'>): string {
  const [host, owner, repo, ...rest] = archive.repo.split('/');
  if (host !== 'github.com' || owner === undefined || repo === undefined || rest.length > 0) {
    throw new Error(`The default source ${archive.name} is at ${archive.repo}: only GitHub's releases are fetched`);
  }
  return `https://github.com/${owner}/${repo}/releases/download/${archive.ref.split('/').map(encodeURIComponent).join('/')}/${SOURCE_ARCHIVE}`;
}

/** What fetchDefaultSources and downloadArchive fetch with. */
export interface FetchOptions {
  fetch?: typeof globalThis.fetch;
  /** How many times a download is tried, when the network or the server fails. Default: 3. */
  attempts?: number;
  /** The wait before the second try, in ms, which doubles with each. Default: 1000. */
  retryDelay?: number;
  log?: (line: string) => void;
}

/**
 * The bytes of `archive`'s source.zip, from its release's public download URL. A network error, a
 * 429 or a 5xx is tried again, up to `attempts` times in all; any other failure rejects at once,
 * with what the release is and why.
 */
export async function downloadArchive(
  archive: Pick<PinnedArchive, 'name' | 'repo' | 'ref'>,
  { fetch = globalThis.fetch, attempts = 3, retryDelay = 1000, log = console.error }: FetchOptions = {},
): Promise<Uint8Array> {
  const url = sourceArchiveUrl(archive);
  const what = `${SOURCE_ARCHIVE} of ${archive.repo}'s release ${archive.ref}, the default source ${archive.name}`;
  for (let attempt = 1; ; attempt++) {
    let failure: string;
    try {
      log(`Fetching ${url}`);
      const response = await fetch(url);
      if (response.ok) {
        return new Uint8Array(await response.arrayBuffer());
      }
      failure = `${response.status} ${response.statusText}`.trimEnd();
      if (response.status !== 429 && response.status < 500) {
        const hint = [401, 403, 404].includes(response.status) ? `: is the release published, with ${SOURCE_ARCHIVE}, in a public repo?` : '';
        throw new Error(`Could not fetch the ${what}: ${failure}${hint}`);
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Could not fetch')) throw err;
      failure = err instanceof Error ? err.message : String(err);
    }
    if (attempt >= attempts) {
      throw new Error(`Could not fetch the ${what}, in ${attempts} tries: ${failure}`);
    }
    await new Promise((done) => setTimeout(done, retryDelay * 2 ** (attempt - 1)));
  }
}

/** What fetchDefaultSources reads with. */
export interface FetchDefaultSourcesOptions extends FetchOptions {
  /** The default sources' file. Default: the app's default-sources.json. */
  file?: string;
  /** Where the fetched archives are kept. Default: DEFAULT_SOURCES_CACHE. */
  cache?: string;
}

/**
 * Fetches the source archive of each default source of `file` that names its release's archive's
 * SHA-256, from the release's public download URL, and keeps it in `cache`, by its SHA-256, once
 * it's checked against the pin. It makes no request for an entry that names none, or for an
 * archive already kept with the pinned bytes. Rejects when an archive can't be fetched or isn't
 * the one pinned.
 */
export async function fetchDefaultSources({ file = DEFAULT_SOURCES_FILE, cache = DEFAULT_SOURCES_CACHE, ...options }: FetchDefaultSourcesOptions = {}): Promise<void> {
  for (const { sha256, ...entry } of readPins(file)) {
    if (sha256 === undefined) continue;
    const path = cachedArchive({ sha256 }, cache);
    if (existsSync(path) && sha256Of(readFileSync(path)) === sha256) continue;
    const bytes = await downloadArchive(entry, options);
    const digest = sha256Of(bytes);
    if (digest !== sha256) {
      throw new Error(`The ${SOURCE_ARCHIVE} of ${entry.repo}'s release ${entry.ref}, the default source ${entry.name}, isn't the one ${basename(file)} pins: its SHA-256 is ${digest}, not ${sha256}`);
    }
    keepArchive(bytes, path);
  }
}

/** Writes an archive's `bytes` to `path`: beside it first, then moved, so a fetch stopped midway leaves no part of it. */
export function keepArchive(bytes: Uint8Array, path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const part = `${path}.${process.pid}.part`;
  writeFileSync(part, bytes);
  renameSync(part, path);
}
