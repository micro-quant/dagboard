// The app's third-party licences: a Vite plugin that writes licenses.txt into the
// build, which About links (the licenses slot, src/shell-slots.ts). It lists:
// - each npm package with code in a bundle, the app's or a worker's, or with a file in the build,
//   such as a font that a stylesheet names, with its licence and the text of each licence file in
//   the package;
// - each icon set the app draws, from the icon subset, whose Tabler is also the picker's full set;
// - with the Pyodide host's assets in the build, Pyodide's runtime with its CPython, and each
//   package of the assets' lock that this repo doesn't build, with the licence from its wheel;
// - with the webR host's assets in the build, webR's runtime and R's, with their licence texts,
//   which the assets hold, and where their source is;
// - then the public datasets in the wheels this repo builds, with their sources (DATA);
// - and the data the sample dagboards' snapshots hold, with each sample's credit and licence,
//   unless it's made up.
// The texts come from the packages. Pyodide's npm package and its standard library ship none, so
// those two are listed with the URL of theirs. Each distinct text is printed once, after the
// header of every package that ships it (licenses/text.ts).
//
// Its check fails the build on an npm package whose licence vite/allowed-licenses.ts
// doesn't allow, so every build checks them; with the assets, on such a wheel too; and on a data
// file in one of this repo's wheels that DATA doesn't list; and with webR's assets, on a webR, an R
// or a recommended R package that RUNTIMES doesn't name by its version.
import { resolve } from 'node:path';
import { releasedLibraries } from '@microquant/pyodide-host/library';
import { SAMPLES, type Sample } from '@microquant/samples';
import type { Plugin, Rollup } from 'vite';
import { ROOT, type IconSet } from './icon-subset.ts';
import { samplesSection } from './licenses/data.ts';
import { iconSetsSection, subsetSets } from './licenses/icons.ts';
import { packageFolder, packageSection } from './licenses/npm.ts';
import { pythonSections } from './licenses/python.ts';
import { rSection } from './licenses/r.ts';
import { grouped, heading, type Section } from './licenses/text.ts';
import { PYODIDE_ASSETS } from './pyodide-assets.ts';
import { WEBR_ASSETS } from './webr-assets.ts';

export { DATA } from './licenses/data.ts';
export { packageFolder, sourceUrl } from './licenses/npm.ts';
export { dataFiles, wheelLicense } from './licenses/python.ts';

/** The file's name in the build. */
const LICENSES_FILE = 'licenses.txt';

interface LicensesOptions {
  /** The Pyodide host's assets, which the build copies. */
  assets?: string;
  /** The webR host's assets, which the build copies. */
  webr?: string;
  /** The icon sets the app draws. */
  iconSets?: () => IconSet[];
  /** The repo's root, for the Python packages it builds. */
  root?: string;
  /** The brick libraries' distributions, which the repo builds too: by default, the default library release's. */
  libraries?: readonly string[];
  /** The samples the build packs, whose data the file credits. */
  samples?: readonly Sample[];
}

/**
 * The file's contents, for the npm packages in `folders`, and what the check refuses: each
 * package whose licence vite/allowed-licenses.ts doesn't allow, and each data file DATA doesn't list.
 */
export function readLicenses(
  folders: Iterable<string>,
  { assets = PYODIDE_ASSETS, webr = WEBR_ASSETS, iconSets = subsetSets, root = ROOT, libraries, samples = SAMPLES }: LicensesOptions = {},
): { file: string; refused: string[] } {
  const packages = new Map<string, Section>();
  const refused: string[] = [];
  for (const folder of folders) {
    const { key, section, refused: why } = packageSection(folder);
    packages.set(key, section);
    if (why !== undefined) refused.push(`npm ${key}: ${why}`);
  }
  const python = pythonSections(assets, root, () => libraries ?? releasedLibraries().map(({ distribution }) => distribution));
  const r = rSection(webr);
  const credited = samplesSection(samples);
  const file = `${[
    "dagboard.ai ships the third-party software below, under these licences. Each package is named with its licence and where its source is, above the text of the licence files it ships; packages that ship the same text share one copy of it.",
    heading('npm packages'),
    ...(packages.size === 0 ? [] : [grouped([...packages.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, section]) => section))]),
    heading('Icon sets'),
    iconSetsSection(iconSets()),
    ...(python === undefined ? [] : [heading('Python'), python.python]),
    ...(r === undefined ? [] : [heading('R'), "R bricks run on webR, which the app loads only when one runs, in a worker of its own, unmodified.", r.r]),
    ...(python?.data === undefined ? [] : [heading('Data'), "The brick libraries ship these public datasets, with where they're from and how to cite them.", python.data]),
    ...(credited === undefined ? [] : [heading('Samples'), "The sample dagboards' snapshots hold this data, with where it's from; the other samples' data is made up.", credited]),
  ].join('\n\n')}\n`;
  return { file, refused: [...refused.sort(), ...(python?.refused ?? []), ...(r?.refused ?? [])] };
}

/** The file's contents, for the npm packages in `folders`. */
export const licensesFile = (folders: Iterable<string>, options: LicensesOptions = {}): string => readLicenses(folders, options).file;

/**
 * The plugins that write licenses.txt: `app` for the app's build, and `worker` for each worker's,
 * which add the packages in their bundles to the file the app's build writes.
 */
export function licenses(options: LicensesOptions = {}): { app: Plugin; worker: () => Plugin } {
  const folders = new Set<string>();
  // Vite names an asset's source file from its root
  let root = process.cwd();
  const collect = (bundle: Rollup.OutputBundle) => {
    for (const output of Object.values(bundle)) {
      // A package's file that the build copies, such as a font that a stylesheet names
      if (output.type === 'asset') {
        for (const name of output.originalFileNames) {
          const folder = packageFolder(resolve(root, name));
          if (folder !== undefined) folders.add(folder);
        }
        continue;
      }
      for (const [id, { renderedLength }] of Object.entries(output.modules)) {
        // A stylesheet's module renders no code, since its CSS goes to its own file
        const folder = renderedLength > 0 || /\.css($|\?)/.test(id) ? packageFolder(id) : undefined;
        if (folder !== undefined) folders.add(folder);
      }
    }
  };
  return {
    app: {
      name: 'licenses',
      apply: 'build',
      configResolved(config) {
        root = config.root;
      },
      buildStart() {
        folders.clear();
      },
      // The workers' builds have run by then, since the app's modules that start them bundle them
      generateBundle: {
        order: 'post',
        handler(_, bundle) {
          collect(bundle);
          const { file, refused } = readLicenses(folders, options);
          if (refused.length > 0) {
            this.error(`The app ships what vite/allowed-licenses.ts doesn't allow:\n${refused.join('\n')}`);
          }
          this.emitFile({ type: 'asset', fileName: LICENSES_FILE, source: file });
        },
      },
    },
    worker: () => ({
      name: 'licenses-worker',
      apply: 'build',
      configResolved(config) {
        root = config.root;
      },
      generateBundle(_, bundle) {
        collect(bundle);
      },
    }),
  };
}
