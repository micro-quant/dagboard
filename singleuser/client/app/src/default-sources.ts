// The app's default sources, as the build pins them (vite/default-sources.ts): each one's pin, with
// its archive's URL under the app's base, which the monoserver's worker reads it from. None where
// the build has them off, so the app's libraries are its built-in sources.
import type { DefaultSourcePin } from '@microquant/contracts/sources';

// Which Vite defines (vite.config.ts)
declare const __DEFAULT_SOURCES__: (Omit<DefaultSourcePin, 'url'> & { path: string })[] | null;

/** The default sources' pins, their archives' URLs resolved against `from`, a URL on the app's origin, or undefined where the build has none. */
export const defaultSourcePins = (from: string): DefaultSourcePin[] | undefined =>
  __DEFAULT_SOURCES__?.map(({ path, ...pin }) => ({ ...pin, url: new URL(`${import.meta.env.BASE_URL}${path}`, from).href }));

/**
 * The libraries the default sources hold, by name, such as `brickutils`, whose bricks the app names
 * `<library>/<module.path>`, as the monoserver does: none where the build has no default sources.
 */
export const defaultLibraries = (): string[] =>
  [...new Set((__DEFAULT_SOURCES__ ?? []).flatMap(({ libraries }) => libraries))].sort();
