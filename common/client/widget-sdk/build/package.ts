// Builds a widget package's folder for the frame, and packs it into the file an app
// installs, or writes it into a dagboard repo:
//   npm run build:example --workspace @microquant/widget-sdk
//   node --experimental-strip-types build/package.ts <folder> [--out <dir>] [--repo <repo>] [--minify]
// The folder holds widget.json, its stylesheet if it names one, and src/index.ts, the widget's
// code. Vite bundles src/index.ts and what it imports, the SDK included, into the manifest's script:
// one classic script with no imports, as the frame runs it, unminified, so people can read what
// runs, unless --minify asks for it minified. The package goes in <folder>/dist/ by default, emptied
// first: widget.json, the script and the stylesheet, and the package file, <name>-<version>.tgz,
// which holds them as `npm pack` would.
// With --repo, the build also goes into the repo's widgets/<type>/, with the folder's src/, ready to
// commit beside the dagboards that use it.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { formatProblems } from '@microquant/contracts/json-schema';
import { packageFileName, widgetFolder, widgetFolderFiles, writePackageFile } from '@microquant/contracts/widget-packages';
import { manifestProblems, type WidgetManifest, type WidgetPackage } from '@microquant/contracts/widgets';
import { build } from 'vite';

/** The widget's code in a package's folder, which the build bundles into the manifest's script. */
export const ENTRY = 'src/index.ts';

/** Reads and checks a package's widget.json. */
function readManifest(folder: string): WidgetManifest {
  const manifest: unknown = JSON.parse(readFileSync(join(folder, 'widget.json'), 'utf8'));
  const problems = formatProblems(manifestProblems(manifest));
  if (problems.length > 0) {
    throw new Error(`${join(folder, 'widget.json')} isn't a valid widget.json:\n${problems.join('\n')}`);
  }
  return manifest as WidgetManifest;
}

export interface BuildOptions {
  /**
   * Whether the script is minified. Default: no, so that people read what runs where it's kept, and
   * the scan checks it. microQuant's catalogue minifies its extensions' packages, whose code is
   * closed source: each frame parses its own script, and a Highcharts chart's, with React and Mantine, is
   * 0.73 MB minified against 1.24 MB.
   */
  minify?: boolean;
}

/**
 * Builds the package in `folder` into `out`, `<folder>/dist` by default, with its package file, and
 * gives its manifest.
 */
export async function buildPackage(folder: string, out = join(folder, 'dist'), { minify = false }: BuildOptions = {}): Promise<WidgetManifest> {
  const manifest = readManifest(folder);
  await build({
    root: folder,
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    // The frame has no process, which React and other libraries read to choose their production
    // build, and a library build leaves it as it is
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
      outDir: out,
      emptyOutDir: true,
      target: 'es2022',
      // Unless asked, the frame runs the script as it is in a repo, where people read it and the scan
      // checks it
      minify,
      lib: { entry: join(folder, ENTRY), formats: ['iife'], name: 'widget', fileName: () => manifest.script },
      rolldownOptions: {
        // A UI library's "use client", which means nothing in one script, is left out without a warning
        onwarn: (warning, warn) => {
          if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning);
        },
        // Strict, as the modules it's built from are
        output: { strict: true },
        // The SDK's constants in place, as Rollup left them, so the app's scan reads lookups such as
        // globalThis[PORT_GLOBAL], which Rolldown would leave to a var, a name the scan doesn't follow
        optimization: { inlineConst: { mode: 'all' } },
      },
    },
  });
  if (manifest.stylesheet !== undefined) {
    mkdirSync(dirname(join(out, manifest.stylesheet)), { recursive: true });
    copyFileSync(join(folder, manifest.stylesheet), join(out, manifest.stylesheet));
  }
  copyFileSync(join(folder, 'widget.json'), join(out, 'widget.json'));
  writeFileSync(join(out, packageFileName(manifest)), await packFolder(out));
  return manifest;
}

/** The package file of a built package's folder: its widget.json and the script and stylesheet it names. */
export async function packFolder(out: string): Promise<Uint8Array> {
  return writePackageFile(readBuilt(out));
}

/**
 * Writes a built package into the dagboard repo at `repo`, in its type's folder, widgets/<type>/,
 * as the single-user app reads it: its widget.json and the script and stylesheet it names, and a
 * copy of the package's src/, which people read and the app doesn't run. A script or stylesheet
 * from an earlier build stays until it's deleted. Gives the folder.
 * @param folder the package's folder, whose src/ is copied
 * @param out its build, as buildPackage() wrote it
 */
export function writeRepoWidget(folder: string, out: string, repo: string): string {
  const pkg = readBuilt(out);
  for (const [path, bytes] of widgetFolderFiles(pkg)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), bytes);
  }
  const target = join(repo, widgetFolder(pkg.manifest.widget.subType));
  // A package kept in the repo's own folder already has its src/ there
  if (resolve(folder) !== resolve(target) && existsSync(join(folder, 'src'))) {
    rmSync(join(target, 'src'), { recursive: true, force: true });
    cpSync(join(folder, 'src'), join(target, 'src'), { recursive: true });
  }
  return target;
}

// A built package's widget.json and the script and stylesheet it names
function readBuilt(out: string): WidgetPackage {
  const manifest = readManifest(out);
  const pkg: WidgetPackage = { manifest, script: readFileSync(join(out, manifest.script), 'utf8') };
  if (manifest.stylesheet !== undefined) {
    pkg.stylesheet = readFileSync(join(out, manifest.stylesheet), 'utf8');
  }
  return pkg;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, repo: { type: 'string' }, minify: { type: 'boolean' } } });
  // npm runs scripts in this package's folder, and says in INIT_CWD where it was run
  const cwd = process.env.INIT_CWD ?? process.cwd();
  if (positionals.length !== 1) {
    console.error('Usage: node --experimental-strip-types build/package.ts <folder> [--out <dir>] [--repo <repo>] [--minify]');
    process.exitCode = 1;
  } else {
    try {
      // The package's own script names it from this package's folder
      const folder = resolve(positionals[0]!);
      const out = values.out === undefined ? undefined : resolve(cwd, values.out);
      const manifest = await buildPackage(folder, out, { minify: values.minify === true });
      const where = out ?? join(folder, 'dist');
      console.log(`${manifest.name} ${manifest.version}: ${where}, packed as ${join(where, packageFileName(manifest))}`);
      if (values.repo !== undefined) {
        console.log(`Written into the repo, to commit: ${writeRepoWidget(folder, where, resolve(cwd, values.repo))}`);
      }
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
  }
}
