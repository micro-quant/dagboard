// The library code the app runs with its default sources (default.ts): the bricks it lists and the
// packages and R libraries its workers get, read from the sources' archives.

import type { RuntimeEnvironmentId } from '@microquant/contracts/shared/runtime';
import type { DefaultSourcePin } from '@microquant/contracts/sources';
import type { Fetch } from '../../registry/library.ts';
import type { LibraryBrick } from '../../registry/registry.ts';
import { DefaultSources, type DefaultLibraryCode } from './default-sources.ts';

/** How the app reads its default sources' libraries: `fetch` reads each archive. */
export interface DefaultSourcesCodeOptions {
  fetch: Fetch;
  runtime: RuntimeEnvironmentId;
  languages?: Record<string, RuntimeEnvironmentId>;
  /** Says why a source's archive can't give its libraries. Default: nothing. */
  onError?: (source: DefaultSourcePin, err: unknown) => void;
}

/**
 * The library code the app runs with default sources: the bricks it lists, `assets`', the
 * runtime's, with the bricks of each library a default source holds read from that source's
 * archive instead, the packages of the Python ones, which every Python worker gets with Start,
 * and the R ones, which every R worker gets with Start (DefaultSources.libraryCode), each archive
 * read with `fetch` once, while the assets' are read. The libraries of a source whose archive the
 * app can't read, or which lacks one's file or code, have neither bricks nor code, and `onError`
 * says why. A library no default source holds keeps the assets' bricks.
 */
export async function defaultSourcesCode(
  assets: readonly LibraryBrick[] | Promise<readonly LibraryBrick[]>, pins: readonly DefaultSourcePin[],
  { fetch, runtime, languages = {}, onError = () => {} }: DefaultSourcesCodeOptions,
): Promise<DefaultLibraryCode> {
  const defaults = new DefaultSources({ pins, fetch });
  try {
    const own = Promise.all(pins.map((pin) => defaults.libraryCode(pin.name, runtime, languages).catch((err: unknown): DefaultLibraryCode => {
      onError(pin, err);
      return { bricks: [], packages: [], rLibraries: [] };
    })));
    const [listed, read] = await Promise.all([assets, own]);
    const held = new Set(defaults.libraries());
    return {
      bricks: [...listed.filter(({ library }) => !held.has(library)), ...read.flatMap(({ bricks }) => bricks)],
      packages: read.flatMap(({ packages }) => packages),
      rLibraries: read.flatMap(({ rLibraries }) => rLibraries),
    };
  } finally {
    defaults.close();
  }
}

/** The library bricks the app lists with default sources, as defaultSourcesCode gives them. */
export const defaultSourcesLibrary = async (
  assets: readonly LibraryBrick[] | Promise<readonly LibraryBrick[]>, pins: readonly DefaultSourcePin[], options: DefaultSourcesCodeOptions,
): Promise<LibraryBrick[]> => (await defaultSourcesCode(assets, pins, options)).bricks;
