// A Vite plugin for the sample dagboards: Vite's dev server serves samples/index.json,
// one samples/<file>.zip per sample and its picture, samples/<file>.svg, under the app's
// base, and the build writes them to samples/ in its folder, as pyodideAssets does for pyodide/.
// @microquant/samples packs them, with no Python, from the dagboards in the default library's
// release, which the Pyodide host's build/library.ts says where to find, and from its
// snapshots; Vite's module runner
// loads it, since Node can't import the contracts' TypeScript. The release build gives them
// content-hashed names. A build with the Pyodide host's assets fails when a sample names a
// library brick that the assets' libraries don't describe, so no release ships it broken.
// With the default sources on, the plugin packs the samples of the samples' default source
// instead (default-sources.ts, defaultSamples), its index and dagboards with the snapshots
// recorded here, and answers the import of the library's index, which @microquant/samples' SAMPLES
// is, with the source's, so the pages' placeholders and the prerendered home count the same samples.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { SAMPLES_INDEX } from '@microquant/contracts/repo-layout';
import { releasedSamples } from '@microquant/pyodide-host/library';
import type { Sample } from '@microquant/samples';
import { runnerImport, type Plugin, type ResolvedConfig } from 'vite';

/** Where the app serves them, under its base. */
const SAMPLES_PATH = 'samples/';

/** The samples' packer, and their check of the libraries' bricks, by path, so they load whatever the app's root. */
const PACKER = createRequire(import.meta.url).resolve('@microquant/samples/pack');
const BRICKS = createRequire(import.meta.url).resolve('@microquant/samples/bricks');

/** The library's index, which @microquant/samples imports as SAMPLES. */
const LIBRARY_INDEX = join(releasedSamples(), SAMPLES_INDEX);

/** Another copy of the library's samples than the one in its release, such as the samples' default source's. */
export interface SamplesSource {
  /** Its samples, as its index lists them. */
  samples: Sample[];
  /** The folder that holds its dagboards/. */
  folder: string;
  /** The libraries whose bricks its dagboards name, by name. */
  libraries: string[];
}

interface SamplesOptions {
  /** The build the bundles' manifests name. */
  build: string;
  /** The Pyodide host's assets, whose libraries the build checks the samples' bricks against when they're built. */
  assets?: string;
  /** Where the samples come from. Default: the library's release. */
  source?: SamplesSource;
}

/** The files of samples/, by name: index.json, and each sample's bundle and picture, of `source`'s samples, or the library's. */
async function pack(build: string, source?: SamplesSource): Promise<Map<string, Uint8Array>> {
  const { module } = await runnerImport<typeof import('@microquant/samples/pack')>(PACKER, { root: dirname(PACKER), logLevel: 'error' });
  return source === undefined ? module.packFolder(build) : module.packFolder(build, source.samples, source.folder, module.sampleBricks(source.libraries));
}

const TYPES: Record<string, string> = {
  '.json': 'application/json',
  '.zip': 'application/zip',
  '.svg': 'image/svg+xml',
};

/** What the samples, `source`'s or the library's, name that the libraries in `folder` don't describe, one line each. */
async function missingBricks(folder: string, source?: SamplesSource): Promise<string[]> {
  const { module } = await runnerImport<typeof import('@microquant/samples/bricks')>(BRICKS, { root: dirname(BRICKS), logLevel: 'error' });
  return source === undefined ? module.missingBricks(folder) : module.missingBricks(folder, source.samples, source.folder, module.sampleBricks(source.libraries));
}

/**
 * Serves the samples at <base>samples/ in dev, packed when first asked for, and writes them to
 * <outDir>/samples/ in the build: `source`'s, where it's given, whose index the library's index's
 * import then gives.
 */
export function samples({ build, assets, source }: SamplesOptions): Plugin {
  let config: ResolvedConfig;
  let files: Promise<Map<string, Uint8Array>> | undefined;
  // Packed once, or again after a failure
  const packed = () => (files ??= pack(build, source).catch((err: unknown) => {
    files = undefined;
    throw err;
  }));
  return {
    name: 'samples',
    configResolved(resolved) {
      config = resolved;
    },
    load(id) {
      return source !== undefined && id.split('?')[0] === LIBRARY_INDEX ? JSON.stringify({ samples: source.samples }) : undefined;
    },
    configureServer(server) {
      const prefix = `${config.base}${SAMPLES_PATH}`;
      server.middlewares.use((req, res, next) => {
        const path = req.url === undefined ? undefined : decodeURIComponent(new URL(req.url, 'http://app').pathname);
        if (path === undefined || !path.startsWith(prefix)) {
          next();
          return;
        }
        const name = path.slice(prefix.length);
        packed().then((all) => {
          const bytes = all.get(name);
          if (bytes === undefined) {
            res.statusCode = 404;
            res.end();
            return;
          }
          res.setHeader('Content-Type', TYPES[name.slice(name.lastIndexOf('.'))]!);
          res.setHeader('Content-Length', bytes.length);
          res.end(bytes);
        }, next);
      });
    },
    async generateBundle() {
      const libraries = assets === undefined ? undefined : join(assets, 'libraries');
      const missing = libraries !== undefined && existsSync(join(libraries, 'index.json')) ? await missingBricks(libraries, source) : [];
      if (missing.length > 0) {
        this.error(
          "The samples name library bricks that the Pyodide host's assets don't describe: build the assets again, " +
            `with npm run build:assets --workspace @microquant/pyodide-host, or change the samples.\n${missing.join('\n')}`,
        );
      }
      for (const [name, source] of await packed()) {
        this.emitFile({ type: 'asset', fileName: `${SAMPLES_PATH}${name}`, source });
      }
    },
  };
}
