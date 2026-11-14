// The steps of each mode: which of the packages' own npm scripts run, in which order, and
// what runs before them when the workspace isn't installed or the Pyodide host's assets aren't
// built, or were built from older code, and it refuses an install that
// package-lock.json doesn't record. main.ts runs them; this file only plans, so the tests
// check every mode without running anything.

/** The modes, in the order the help lists them. */
export const MODES = ['dev', 'preview', 'release', 'site', 'assets', 'test'] as const;
export type Mode = (typeof MODES)[number];

/** Where each server listens unless --port says otherwise: Vite's defaults, and the site next to the app. */
const PORTS = { dev: 5173, preview: 4173, release: 4173, site: 5174 } as const;
/** The Pyodide host's assets, from the repository root, and the file a build of them writes last. */
export const ASSETS = 'singleuser/workers/pyodide-host/dist';
export const ASSETS_LOCK = `${ASSETS}/pyodide-lock.json`;
/** The CPython the assets build with: Pyodide runs its bytecode. */
const ASSETS_PYTHON = '3.14';
/** The app's Vite cache, from the repository root: its pre-bundles of the packages installed. */
export const APP_VITE_CACHE = 'singleuser/client/app/node_modules/.vite';
/** The most differences from package-lock.json that a refusal names; it counts the rest. */
export const SHOWN_CHANGES = 5;

/** A command, run from the repository root. */
export interface Step {
  /** What it does, printed before it runs. */
  label: string;
  command: string[];
  env?: Record<string, string>;
}

/** Steps run one after another; the steps of a group run side by side, as servers, until one stops. */
export type Plan = (Step | Step[])[];

export interface Options {
  /** Skip the Pyodide host's assets: the app runs, and no brick does. */
  noPython?: boolean;
  /** Build the assets even when they're there and built from this code. */
  rebuildAssets?: boolean;
  /** The CPython 3.14 that builds the assets. Default: python3.14 where it's on PATH, else python3. */
  python?: string;
  /** `npm ci` even when the workspace is installed. */
  install?: boolean;
  /** The address the server listens on, such as 0.0.0.0. Default: localhost. */
  host?: string;
  /** The server's port: the app's, or the site's in the site mode. */
  port?: number;
  /** test: the suites on Pyodide too. */
  pyodide?: boolean;
  /** test: the browser tests too. */
  e2e?: boolean;
  /** test --e2e: one browser, chromium, firefox or webkit, rather than the three. */
  browser?: string;
}

/** What the machine has, which main.ts reads before planning. */
export interface Facts {
  /** The workspace's node_modules is installed. */
  installed: boolean;
  /** How the install differs from package-lock.json (install.ts), when it's installed: none when they agree. */
  changes?: string[];
  /** The Pyodide host's assets are built. */
  assets: boolean;
  /**
   * The assets were built from other bridge-core or host code than this, or before
   * their builds recorded what they were built from (the host's build/inputs.ts).
   */
  assetsStale?: boolean;
  /** The version of the Python that would build the assets, such as 3.14, or undefined when there's none. */
  python?: string;
}

/** Why a mode can't run as asked. */
export class Refused extends Error {}

/** The step as a shell line from the repository root, with its environment. */
export function shown(step: Step): string {
  const quote = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);
  const env = Object.entries(step.env ?? {}).map(([name, value]) => `${name}=${quote(value)} `);
  return env.join('') + step.command.map(quote).join(' ');
}

/** `npm run <script>` in a workspace package, with `args` passed on to the script. */
function script(pkg: string, name: string, args: string[] = []): string[] {
  return ['npm', 'run', name, '--workspace', pkg, ...(args.length ? ['--', ...args] : [])];
}

/** Vite's server options: a fixed port, which fails rather than moving when taken, and the address. */
function serverArgs(port: number | undefined, host: string | undefined): string[] {
  return [...(port === undefined ? [] : ['--port', String(port), '--strictPort']), ...(host === undefined ? [] : ['--host', host])];
}

/** The URL a server shows on this machine. */
function url(port: number): string {
  return `http://localhost:${port}/`;
}

function assetsSteps(options: Options, facts: Facts, stale: boolean): Step[] {
  const python = options.python ?? 'python3';
  const why = stale ? 'The Pyodide host\'s code changed since its assets were built, and they' : 'The Pyodide host\'s assets';
  if (facts.python !== ASSETS_PYTHON) {
    throw new Refused(
      `${why} build with CPython ${ASSETS_PYTHON}, and ${python} is ${facts.python ?? 'missing'}: ` +
        `name one with --python, or run without bricks with --no-python.`,
    );
  }
  return [
    { label: "Fetching Pyodide's packages", command: script('@microquant/bridge-core-pyodide', 'fetch') },
    {
      label: stale ? "The Pyodide host's code changed: building its assets again" : "Building the Pyodide host's assets",
      command: script('@microquant/pyodide-host', 'build:assets', options.python === undefined ? [] : ['--python', options.python]),
    },
  ];
}

/** The steps of `mode`, from the workspace's install to the server or the last check. */
export function plan(mode: Mode, options: Options = {}, facts: Facts): Plan {
  refuseOptions(mode, options);
  refuseChangedInstall(options, facts);
  const steps: Plan = [];
  if (options.install || !facts.installed) {
    steps.push({ label: 'Installing the workspace', command: ['npm', 'ci'] });
  }
  const assets = assetsFor(mode, options, facts);
  if (mode !== 'test') {
    steps.push(...assets);
  }
  steps.push(...modeSteps(mode, options, assets));
  return steps;
}

/** Refuses the options that don't go together, or don't go with `mode`. */
function refuseOptions(mode: Mode, options: Options): void {
  if (mode === 'release' && options.noPython) {
    throw new Refused('The release holds the Pyodide host\'s assets, so it needs them: drop --no-python.');
  }
  if ((options.pyodide || options.e2e || options.browser) && mode !== 'test') {
    throw new Refused('--pyodide, --e2e and --browser are for the test mode.');
  }
  if (options.browser !== undefined && !options.e2e) {
    throw new Refused('--browser picks the browser of the e2e tests: add --e2e.');
  }
}

/** Refuses an install that package-lock.json doesn't record, naming what differs, unless --install installs again. */
function refuseChangedInstall(options: Options, facts: Facts): void {
  const changes = facts.changes ?? [];
  if (facts.installed && changes.length > 0 && !options.install) {
    const more = changes.length > SHOWN_CHANGES ? [`and ${changes.length - SHOWN_CHANGES} more`] : [];
    throw new Refused(
      'Dependencies changed since your last install: run `npm ci`, or add --install.\n' +
        [...changes.slice(0, SHOWN_CHANGES), ...more].map((change) => `  ${change}`).join('\n'),
    );
  }
}

/**
 * The assets' steps, when this mode serves them and they're missing, stale or asked for again:
 * before the server, or before the browser tests. The suites on Pyodide build them themselves.
 */
function assetsFor(mode: Mode, options: Options, facts: Facts): Step[] {
  const serves = mode === 'test' ? Boolean(options.e2e) && !options.pyodide : mode !== 'assets' && !options.noPython;
  const stale = facts.assets && Boolean(facts.assetsStale) && !options.rebuildAssets;
  return mode === 'assets' || (serves && (options.rebuildAssets || !facts.assets || stale))
    ? assetsSteps(options, facts, mode !== 'assets' && stale)
    : [];
}

/** The mode's own steps, after the install and the assets: its server, or its checks. */
function modeSteps(mode: Mode, options: Options, assets: Step[]): Plan {
  const { host } = options;
  switch (mode) {
    case 'dev':
      return [{
        label: `The app in Vite's dev server, on ${url(options.port ?? PORTS.dev)}`,
        command: script('@microquant/app', 'dev', serverArgs(options.port, host)),
      }];
    case 'preview':
      return [
        { label: "Building the app's static files", command: script('@microquant/app', 'build') },
        {
          label: `The app's build, with the host's headers, on ${url(options.port ?? PORTS.preview)}`,
          command: script('@microquant/app', 'preview', serverArgs(options.port, host)),
        },
      ];
    case 'release':
      // Brotli at quality 1, as the browser tests build it: Vite's preview serves the files, not their .br
      return [
        { label: 'Building the release', command: script('@microquant/app', 'build:release', ['--assets', ASSETS, '--quality', '1']) },
        {
          label: `The release, with its Service Worker, on ${url(options.port ?? PORTS.release)}`,
          command: script('@microquant/app', 'preview', serverArgs(options.port, host)),
        },
      ];
    case 'site':
      return [siteServers(options)];
    case 'assets':
      return [];
    case 'test':
      return testSteps(options, assets);
  }
}

/** The app's dev server and the site's, side by side, the site naming the app. */
function siteServers({ port = PORTS.site, host }: Options): Step[] {
  return [
    {
      label: `The app in Vite's dev server, on ${url(PORTS.dev)}`,
      command: script('@microquant/app', 'dev', serverArgs(PORTS.dev, host)),
    },
    {
      label: `The site's pages in Vite's dev server, on ${url(port)}docs/, naming the app on ${url(PORTS.dev)}`,
      command: script('@microquant/site', 'dev', serverArgs(port, host)),
      env: { SITE_APP_URL: url(PORTS.dev) },
    },
  ];
}

/** The test mode's checks, then the suites on Pyodide and the browser tests where asked, the assets before the browser tests. */
function testSteps(options: Options, assets: Step[]): Step[] {
  const steps: Step[] = [
    { label: 'Typechecking the workspace', command: ['npm', 'run', 'typecheck'] },
    { label: 'Linting the workspace, and its boundary and manifest checks', command: ['npm', 'run', 'lint'] },
    { label: "Running the workspace's tests", command: ['npm', 'test'] },
  ];
  if (options.pyodide) {
    steps.push({ label: 'Running the suites on Pyodide, after building its assets', command: ['npm', 'run', 'test:pyodide'] });
  }
  if (options.e2e) {
    steps.push(...assets, {
      label: `Running the app's browser tests in ${options.browser ?? 'Chromium, Firefox and WebKit'}`,
      command: script('@microquant/app', 'e2e', options.browser === undefined ? [] : ['--project', options.browser]),
    });
  }
  return steps;
}
