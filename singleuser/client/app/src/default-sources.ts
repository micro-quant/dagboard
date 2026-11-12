// The app's default sources, as the build lists them (vite/default-sources.ts): each one's repo,
// the release tag a new workspace starts it at, and the libraries it holds, which the monoserver's
// worker reads as git sources. None where the build has them off, so the app's libraries are its
// built-in sources.
import type { DefaultSourcePin } from '@microquant/contracts/sources';

// Which Vite defines (vite.config.ts)
declare const __DEFAULT_SOURCES__: DefaultSourcePin[] | null;

/** The default sources, or undefined where the build has none. */
export const defaultSourcePins = (): DefaultSourcePin[] | undefined => __DEFAULT_SOURCES__ ?? undefined;

/**
 * The libraries the default sources hold, by name, such as `brickutils`, whose bricks the app names
 * `<library>/<module.path>`, as the monoserver does: none where the build has no default sources.
 */
export const defaultLibraries = (): string[] =>
  [...new Set((__DEFAULT_SOURCES__ ?? []).flatMap(({ libraries }) => libraries))].sort();
