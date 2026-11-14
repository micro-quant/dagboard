// npm run su -- [mode] [options]: runs the single-user edition on this machine in one of its
// modes, with the steps that mode needs first. plan.ts says which steps; this runs them from the
// repository root, one after another, and a group's servers side by side until one stops or the
// user presses Ctrl-C. --dry-run prints them instead. node-check.mjs has checked the Node first.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
// By its path, since this runs before the workspace is installed: it needs only Node's own modules
import { builtHash, inputsHash } from '../../workers/pyodide-host/build/inputs.ts';
import { defaultPython } from '../../workers/pyodide-host/build/python.ts';
import { installChanges, type Lockfile } from './install.ts';
import { APP_VITE_CACHE, ASSETS, ASSETS_LOCK, MODES, plan, Refused, shown, type Facts, type Mode, type Options, type Plan, type Step } from './plan.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

const USAGE = `Usage: npm run su -- [mode] [options]

Modes:
  dev       the app in Vite's dev server, on http://localhost:5173/ (the default)
  preview   the app's static build, served with the host's headers, on http://localhost:4173/
  release   the release build, with its Service Worker, on http://localhost:4173/
  site      the dagboard.ai site on http://localhost:5174/, linking to the app's dev server
  assets    build the Pyodide host's assets, and nothing else
  test      typecheck, lint and test the workspace

Options:
  --no-python       skip the Pyodide host's assets: the app runs, and no brick does
  --rebuild-assets  build the assets even when they're there
  --python <exe>    the CPython 3.14 that builds the assets (default: python3.14 if on PATH, else python3)
  --install         run npm ci even when the workspace is installed
  --host <address>  where the server listens, such as 0.0.0.0 (default: localhost)
  --port <port>     the server's port: the app's, or the site's in the site mode
  --pyodide         test: the suites on Pyodide too
  --e2e             test: the app's browser tests too
  --browser <name>  test --e2e: chromium, firefox or webkit, rather than all three
  --dry-run         print the steps instead of running them

See singleuser/dev/README.md.`;

/** The Python's version, such as 3.14, or undefined when it doesn't run. */
function pythonVersion(python: string): string | undefined {
  const run = spawnSync(python, ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])'], { encoding: 'utf8' });
  return run.status === 0 ? run.stdout.trim() : undefined;
}

const readLockfile = (path: string): Lockfile => JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as Lockfile;

function facts(options: Options): Facts {
  // npm's hidden lockfile, what it installed
  const installed = existsSync(join(ROOT, 'node_modules', '.package-lock.json'));
  const assets = existsSync(join(ROOT, ASSETS_LOCK));
  return {
    installed,
    changes: installed
      ? installChanges(readLockfile('package-lock.json'), readLockfile('node_modules/.package-lock.json'), (path) => existsSync(join(ROOT, path)))
      : [],
    assets,
    assetsStale: assets && !options.noPython && builtHash(join(ROOT, ASSETS)) !== inputsHash(),
    python: pythonVersion(options.python ?? defaultPython()),
  };
}

function start(step: Step): ChildProcess {
  console.log(`\n> ${step.label}\n  ${shown(step)}`);
  const [command, ...args] = step.command;
  // In a process group of its own, so that stopping the step stops what npm starts under it: npm
  // runs a script through sh, which doesn't pass signals on
  return spawn(command, args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...step.env }, detached: true });
}

/** Stops the child's process group, when it's still there. */
function stopGroup(child: ChildProcess) {
  try {
    if (child.pid !== undefined) {
      process.kill(-child.pid, 'SIGTERM');
    }
  } catch {
    // It has stopped already
  }
}

/** Resolves to the child's exit code. */
function finished(child: ChildProcess): Promise<number> {
  return new Promise((done) => {
    child.on('error', (err) => {
      console.error(err.message);
      done(1);
    });
    child.on('exit', (code, signal) => done(code ?? (signal ? 1 : 0)));
  });
}

/** Runs the plan's steps, stopping at the first that fails, and resolves to the exit code. */
async function run(steps: Plan): Promise<number> {
  let children: ChildProcess[] = [];
  let interrupted = false;
  // Ctrl-C, or a harness stopping this, stops the steps' groups too, then waits for them
  const stop = () => children.forEach(stopGroup);
  const interrupt = () => {
    interrupted = true;
    stop();
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, interrupt);
  }
  for (const item of steps) {
    children = (Array.isArray(item) ? item : [item]).map(start);
    const exits = children.map(finished);
    // A group ends with its first server: the others stop with it
    const code = await Promise.race(exits);
    stop();
    await Promise.all(exits);
    if (interrupted) {
      return 130;
    }
    if (code !== 0) {
      return code;
    }
  }
  return 0;
}

/** What the command line asks for: a mode with its options, or the help. */
type CommandLine = { help: true } | { help: false; mode: Mode; options: Options; dryRun: boolean };

/** Reads the command line, refusing with the usage, or with what's wrong, where it doesn't parse. */
function commandLine(argv: string[]): CommandLine {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      'no-python': { type: 'boolean' },
      'rebuild-assets': { type: 'boolean' },
      python: { type: 'string' },
      install: { type: 'boolean' },
      host: { type: 'string' },
      port: { type: 'string' },
      pyodide: { type: 'boolean' },
      e2e: { type: 'boolean' },
      browser: { type: 'string' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    return { help: true };
  }
  const mode = (positionals[0] ?? 'dev') as Mode;
  const port = values.port === undefined ? undefined : Number(values.port);
  if (!MODES.includes(mode) || positionals.length > 1 || (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536))) {
    throw new Refused(USAGE);
  }
  if (values.browser !== undefined && !['chromium', 'firefox', 'webkit'].includes(values.browser)) {
    throw new Refused('--browser is chromium, firefox or webkit');
  }
  const options: Options = {
    noPython: values['no-python'],
    rebuildAssets: values['rebuild-assets'],
    python: values.python,
    install: values.install,
    host: values.host,
    port,
    pyodide: values.pyodide,
    e2e: values.e2e,
    browser: values.browser,
  };
  return { help: false, mode, options, dryRun: Boolean(values['dry-run']) };
}

/** Clears the app's Vite cache, when there's one: its pre-bundles of the packages would outlive a changed install. */
function clearViteCache(): void {
  if (existsSync(join(ROOT, APP_VITE_CACHE))) {
    // Vite makes them again only when the lockfile or its config changes
    rmSync(join(ROOT, APP_VITE_CACHE), { recursive: true, force: true });
    console.log(`The install changed, so the app's Vite cache is cleared: ${APP_VITE_CACHE}`);
  }
}

/** Prints the steps as shell lines, with `&` before the servers that run side by side. */
function printSteps(steps: Plan): void {
  for (const item of steps) {
    for (const step of Array.isArray(item) ? item : [item]) {
      console.log(`${Array.isArray(item) ? '& ' : '+ '}${shown(step)}`);
    }
  }
}

async function main(argv: string[]): Promise<number> {
  const line = commandLine(argv);
  if (line.help) {
    console.log(USAGE);
    return 0;
  }
  const { mode, options, dryRun } = line;
  const machine = facts(options);
  if (machine.changes?.length && !dryRun) {
    clearViteCache();
  }
  const steps = plan(mode, options, machine);
  if (dryRun) {
    printSteps(steps);
    return 0;
  }
  return run(steps);
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (err) {
  console.error(err instanceof Refused || err instanceof TypeError ? err.message : err);
  process.exitCode = err instanceof Refused || err instanceof TypeError ? 2 : 1;
}
