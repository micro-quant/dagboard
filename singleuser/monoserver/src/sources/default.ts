// The app's default sources (@microquant/contracts/sources, default-sources.ts): the libraries
// and samples every workspace has, each read from the archive of the release the app pins.
// The archive holds the libraries' folders as they are, `py/<library>/…`, `<library>/py/…`
// and `<library>/r/…`, and the samples' `dagboards/`, each a .dgb file, with the
// `index.json` that lists them. The app fetches it, checks it against the pin's SHA-256, which a
// changed or wrong file fails, and reads its dagboards into a store of its own, in memory, where
// they open read-only and copy into another source. Their files name the libraries' bricks
// `<library>.<module.path>`, by their module path from the libraries' root, as the libraries'
// own samples do (defaultLibraryBrickIds), which the app reads as its ids. A default
// source is the app's, not the workspace's: no record of the workspace names it, so every
// workspace has the app's default sources, at the app's pin, which moves with the app's
// releases. Its code is the app's own, so it's trusted, and its dagboards' bricks run in the
// workspace's hosts. They're library bricks: the stores keep their stored ids,
// `_root.lib/<library>/<module.path>`, and the app names them `<library>/<module.path>`, as any
// source's bricks (SourcesOptions.shortLibraries).
//
// The archive also holds each of its libraries' files, `.dagboard/libraries/<name>.json`, as the
// app's build writes them for the runtime's assets (registry/library.ts): its bricks' metadata,
// which a browser can't compute for hundreds of bricks before their first list. The worker reads
// them before its router starts (defaultSourcesCode), and the registry lists those libraries'
// bricks from them, instead of from the runtime's assets. The bricks run from the archive too: each
// Python library's package, from the folder whose pyproject.toml names the library, which every
// Python worker gets with Start and imports in place of the runtime's wheel of it, and each R
// library, read from the folder whose DESCRIPTION's Package is the library, which every R worker
// gets with Start and attaches in place of the runtime's copy of it. A source whose archive can't
// give a library's file or its code leaves its libraries with neither. Listing the sources reads
// the archive's dagboards and index, once, and opening a source reads its dagboards into its
//
// The modules in default/ hold its parts: the DefaultSources class (default-sources.ts), the
// archive and its files (archive.ts), the libraries' folders in it (folders.ts), an R library read
// from its folder (r-library.ts), and the library code the app runs with them (code.ts).

export { defaultSourcesCode, defaultSourcesLibrary, type DefaultSourcesCodeOptions } from './default/code.ts';
export { DefaultSources, type DefaultLibraryCode, type DefaultSourcesOptions } from './default/default-sources.ts';
export { LIBRARIES_FOLDER, libraryFilePath, readArchive } from './default/archive.ts';
