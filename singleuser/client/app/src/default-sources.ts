// The app's default sources, as the build lists them (vite/default-sources.ts): each one's repo,
// the release tag a new workspace starts it at, and the libraries it holds, the app's libraries,
// which the monoserver's worker reads as git sources.
import type { DefaultSourcePin } from '@microquant/contracts/sources';

// Which Vite defines (vite.config.ts)
declare const __DEFAULT_SOURCES__: DefaultSourcePin[];

/** The default sources. */
export const defaultSourcePins = (): DefaultSourcePin[] => __DEFAULT_SOURCES__;

/**
 * The libraries the default sources hold, by name, such as `brickutils`, whose bricks the app names
 * `<library>/<module.path>`, as the monoserver does.
 */
export const defaultLibraries = (): string[] => [...new Set(__DEFAULT_SOURCES__.flatMap(({ libraries }) => libraries))].sort();
