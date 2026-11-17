// The app's default sources (@microquant/contracts/sources, default-sources.ts): the libraries of
// bricks and the sample dagboards a new workspace starts with, each a git repo at the release tag
// the app's build names. A workspace keeps a record of each, as it keeps the git sources the user
// adds, so the user may remove one, add it back, or move it to a newer release once they've
// reviewed what it changes. The app gives a workspace each default source once, the first time it
// opens it, so one the user removed stays removed. Each is read from its repo's host as any git
// source is, and kept in the workspace's git objects, so it opens again offline.
//
// A default source isn't untrusted, since the app names its repo, and its libraries are the app's
// own: their bricks are library bricks, which the stores keep as `_root.lib/<library>/<module.path>`
// and the app names `<library>/<module.path>`, as `brickutils/txt.uppercase`, whichever release the
// workspace reads them at, so every dagboard that names them keeps working. They run in the
// workspace's own hosts: every Python worker gets each Python library's package with Start, read
// from its folder at the commit, and every R worker each R library. The registry lists their bricks
// from their metadata (default/metadata.ts). The library code follows the workspace's records, so
// removing a source takes its bricks away, and moving it changes them, while the app runs.
//
// Its dagboards open in their bucket, its name, read-only, and copy into another source with no
// trust asked. They're not in the `*` listing, and their files name the libraries' bricks
// `<library>.<module.path>`, which their store keeps as the stored ids.
//
// The modules in default/ hold its parts: the DefaultSources class, the default sources' driver
// (default-sources.ts), what a default source reads of its repo, in each layout a library repo may
// have (layout.ts), its libraries' metadata (metadata.ts), an R library read from its folder
// (r-library.ts), and the library code the app runs with them (code.ts).

export { LibraryCode, type DefaultLibraryCode } from './default/code.ts';
export {
  DefaultSources, GIVEN_DEFAULTS, isDefaultRecord, type DefaultSourcesDescriptions, type DefaultSourcesOptions, type ListedDefaultSource,
} from './default/default-sources.ts';
export { LIBRARIES_FOLDER, libraryFilePath, pickDefaultFiles } from './default/layout.ts';
