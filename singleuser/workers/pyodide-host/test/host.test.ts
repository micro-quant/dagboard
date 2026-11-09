// The host's JavaScript side, on a fake Pyodide: the order of its calls, the Date it replaces
// before Pyodide starts, the interrupt buffer, a start before Start, Start's packages, the packages each
// call's code imports, in as many rounds as loading them takes, the analyser's calls and
// PutDataFiles, which load none, the statuses the Python module answers, UNAVAILABLE once Pyodide
// has failed, while starting too, or a WebAssembly call has stalled, and what the host says it's doing.

import { create, toBinary } from '@bufbuild/protobuf';
import { Client, Code, CONNECT, RpcError } from '@microquant/contracts/rpc';
import {
  ANALYZE_CODE, ANALYZE_PROJECT, PUT_DATA_FILES, READ_CODE, READ_SHEET, SCAN_CODE, SHEET_TABLES, START_RUNTIME_WORKER, WORKER_COMPUTE,
  WORKER_COMPUTE_TMP_FN,
} from '@microquant/contracts/runtime-worker';
import { ComputeTmpFnRequestSchema } from '@microquant/contracts/shared/faasd';
import type { PyodideAPI } from 'pyodide';
import { describe, expect, it } from 'vitest';
import { PRESTART } from '../src/assets.ts';
import { HOST_MODULE, pyodideHost, serveConnections, type Scope } from '../src/host.ts';
import type { DateScope } from '../src/utc.ts';

const CONTEXT = { metadata: {}, signal: new AbortController().signal };
const BODY = toBinary(ComputeTmpFnRequestSchema, create(ComputeTmpFnRequestSchema, { code: 'import numpy\n' }));

// A Pyodide whose host module gives `imports` in turn, or refuses one with its status and message,
// keeps the lock it's given in `locks`, loading the packages `loads` names for
// each code, and answers with `answer`, or fails as Pyodide does on a WebAssembly trap with `fails`,
// or with the error it marks but an API that still works with `fails` 'marked', as where its
// handling failed too. With `failsStarting`, importing the host's module fails so.
function fakePyodide(module: {
  imports?: (string | [number, string])[]; loads?: Record<string, string[]>; answer: [number, Uint8Array | string | undefined]; fails?: boolean | 'marked';
  failsStarting?: boolean;
}) {
  const calls: string[] = [];
  const locks: string[] = [];
  const imports = [...(module.imports ?? [])];
  let failed = false;
  const trap = (): Error =>
    Object.assign(new WebAssembly.RuntimeError("access to a null reference (evaluating '__pyproxy_apply(t,e,n,o,s)')"), { pyodide_fatal_error: true });
  const py = {
    get globals() {
      if (failed) {
        throw new Error('Pyodide already fatally failed and can no longer be used.');
      }
      return {};
    },
    loadedPackages: {} as Record<string, string>,
    // The lock it started from: a package that gives two modules, and one that gives one
    lockfile: {
      packages: {
        pandas: { imports: ['pandas'], depends: [], file_name: 'pandas.whl' },
        'scikit-learn': { imports: ['sklearn', 'sklearn_extra'], depends: ['pandas'], file_name: 'scikit_learn.whl' },
      },
    },
    setInterruptBuffer: (buffer: Uint8Array | undefined) => calls.push(buffer === undefined ? 'no interrupt' : `interrupt ${buffer.length}`),
    runPython: () => calls.push('zone check'),
    loadPackagesFromImports: async (code: string, { errorCallback }: { errorCallback: (e: string) => void }) => {
      calls.push(`load ${code}`);
      if (code.includes('missing')) {
        errorCallback('No known package with name missing');
      }
      (module.loads?.[code] ?? []).forEach((name) => (py.loadedPackages[name] = 'default channel'));
    },
    pyimport: (name: string) => {
      calls.push(`import ${name}`);
      if (module.failsStarting) {
        throw trap();
      }
      return {
        imports: (method: string) => {
          calls.push(`imports ${method}`);
          const next = imports.shift();
          return { toJs: () => (Array.isArray(next) ? next : [0, next]), destroy: () => {} };
        },
        use_lock: (lock: string) => void locks.push(lock),
        answer: (method: string) => {
          calls.push(`answer ${method}`);
          if (module.fails) {
            failed = module.fails === true;
            throw trap();
          }
          return { toJs: () => module.answer, destroy: () => calls.push('destroy') };
        },
        code: (
          method: string, name: string, data: Uint8Array, steps: readonly string[] | undefined, member: string | undefined,
          ranges: readonly string[] | undefined,
        ) => {
          const where = member === undefined ? '' : ` in ${member}`;
          calls.push(`code ${method} ${name} ${data.length} ${JSON.stringify(steps ?? 'every step')}${where}${ranges ? ` ${JSON.stringify(ranges)}` : ''}`);
          return { toJs: () => module.answer, destroy: () => calls.push('destroy') };
        },
        put_data: (paths: string[], files: Uint8Array[], remove: string[]) => {
          calls.push(`put ${paths.map((path, i) => `${path} ${files[i]?.length}`).join(', ')}; remove ${remove.join(', ')}`);
          return { toJs: () => module.answer, destroy: () => calls.push('destroy') };
        },
        put_packages: (paths: string[], files: Uint8Array[]) => {
          calls.push(`packages ${paths.map((path, i) => `${path} ${files[i]?.length}`).join(', ')}`);
          return { toJs: () => module.answer, destroy: () => calls.push('destroy') };
        },
        scan: (paths: readonly string[], texts: readonly string[], modules: readonly string[]) => {
          calls.push(`scan ${JSON.stringify(paths)} ${JSON.stringify(texts)} ${JSON.stringify(modules)}`);
          return { toJs: () => module.answer, destroy: () => calls.push('destroy') };
        },
      };
    },
  };
  return { py: py as unknown as PyodideAPI, calls, locks };
}

const errorOf = (promise: Promise<unknown>): Promise<RpcError> =>
  promise.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);

describe('pyodideHost', () => {
  it("replaces the scope's Date before Pyodide starts, and gives Python the interrupt buffer", async () => {
    const scope: DateScope = { Date };
    const { py, calls } = fakePyodide({ answer: [0, new Uint8Array([1])] });
    let dateWhenLoaded: DateConstructor | undefined;
    const host = pyodideHost({ scope, load: async () => ((dateWhenLoaded = scope.Date), py) });

    await expect(host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/', interrupt: new Uint8Array(1) }, CONTEXT)).resolves.toEqual({});
    expect(dateWhenLoaded).not.toBe(Date);
    expect(new dateWhenLoaded!(2026, 0, 1).getTimezoneOffset()).toBe(0);
    expect(calls).toEqual(['interrupt 1', 'zone check', `import ${HOST_MODULE}`]);
    await expect(errorOf(host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
  });

  it('prestarts as Start does but for the interrupt buffer, which Start, from the same assets, then gives', async () => {
    const scope: DateScope = { Date };
    const { py, calls } = fakePyodide({ answer: [0, new Uint8Array([1])] });
    const loads: unknown[] = [];
    let dateWhenLoaded: DateConstructor | undefined;
    const host = pyodideHost({ scope, load: async (request) => (loads.push(request), (dateWhenLoaded = scope.Date), py) });

    host.prestart('https://app.test/');
    host.prestart('https://app.test/other/');
    await expect(errorOf(host.unary(WORKER_COMPUTE, BODY, CONTEXT))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(loads).toEqual([{ assets: 'https://app.test/' }]);
    expect(new dateWhenLoaded!(2026, 0, 1).getTimezoneOffset()).toBe(0);
    expect(calls).toEqual(['zone check', `import ${HOST_MODULE}`]);

    await expect(host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/', interrupt: new Uint8Array(1) }, CONTEXT)).resolves.toEqual({});
    expect(loads).toHaveLength(1);
    expect(calls).toEqual(['zone check', `import ${HOST_MODULE}`, 'interrupt 1']);
    await expect(host.unary(WORKER_COMPUTE, BODY, CONTEXT)).resolves.toEqual(new Uint8Array([1]));
    await expect(errorOf(host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
    host.prestart('https://app.test/');
    expect(loads).toHaveLength(1);
  });

  it('fails a Start that names other assets than the prestart, or after a prestart that failed, and a prestart after Start does nothing', async () => {
    const { py } = fakePyodide({ answer: [0, new Uint8Array([1])] });
    const other = pyodideHost({ scope: { Date }, load: async () => py });
    other.prestart('https://app.test/a/');
    await expect(errorOf(other.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/b/' }, CONTEXT))).resolves.toMatchObject({
      code: Code.FAILED_PRECONDITION, message: 'the runtime worker started Pyodide from https://app.test/a/, not https://app.test/b/',
    });
    await expect(errorOf(other.unary(WORKER_COMPUTE, BODY, CONTEXT))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });

    // The failure waits for Start, with no unhandled rejection meanwhile
    const failed = pyodideHost({ scope: { Date }, load: async () => {
      throw new Error('Traceback (most recent call last):\nModuleNotFoundError: No module named \'bridge_core\'\n');
    } });
    failed.prestart('https://app.test/');
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(errorOf(failed.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT))).resolves.toMatchObject({
      code: Code.INTERNAL, message: "could not start Pyodide: ModuleNotFoundError: No module named 'bridge_core'",
    });

    let loads = 0;
    const started = pyodideHost({ scope: { Date }, load: async () => (loads++, py) });
    await started.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);
    started.prestart('https://app.test/');
    expect(loads).toBe(1);
  });

  it("loads the packages a call's code imports, then answers with the module's bytes", async () => {
    const { py, calls } = fakePyodide({ imports: ['import numpy\n'], answer: [0, new Uint8Array([7, 8])] });
    const host = pyodideHost({ scope: { Date }, load: async () => py });
    await host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);
    calls.length = 0;

    await expect(host.unary(WORKER_COMPUTE_TMP_FN, BODY, CONTEXT)).resolves.toEqual(new Uint8Array([7, 8]));
    expect(calls).toEqual([`imports ${WORKER_COMPUTE_TMP_FN}`, 'load import numpy\n', `answer ${WORKER_COMPUTE_TMP_FN}`, 'destroy']);
  });

  it("asks again while a call's packages load more, as a library's modules import their own", async () => {
    const library = 'import examples\n';
    const modules = 'import examples\nimport ta\n';
    const { py, calls } = fakePyodide({
      imports: [library, modules, modules],
      loads: { [library]: ['microquant-examples', 'numpy'], [modules]: ['ta'] },
      answer: [0, new Uint8Array([1])],
    });
    const host = pyodideHost({ scope: { Date }, load: async () => py });
    await host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);
    calls.length = 0;

    await expect(host.unary(WORKER_COMPUTE, BODY, CONTEXT)).resolves.toEqual(new Uint8Array([1]));
    expect(calls).toEqual([
      `imports ${WORKER_COMPUTE}`, `load ${library}`, `imports ${WORKER_COMPUTE}`, `load ${modules}`, `imports ${WORKER_COMPUTE}`,
      `answer ${WORKER_COMPUTE}`, 'destroy',
    ]);
  });

  it('reads no interrupt while packages load, and reads it again before the call is answered, as after a load that fails', async () => {
    const { py, calls } = fakePyodide({ imports: ['import numpy\n', '', 'import missing\n'], answer: [0, new Uint8Array([1])] });
    const host = pyodideHost({ scope: { Date }, load: async () => py });
    await host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/', interrupt: new Uint8Array(1) }, CONTEXT);
    calls.length = 0;

    await expect(host.unary(WORKER_COMPUTE_TMP_FN, BODY, CONTEXT)).resolves.toEqual(new Uint8Array([1]));
    expect(calls).toEqual([`imports ${WORKER_COMPUTE_TMP_FN}`, 'no interrupt', 'load import numpy\n', 'interrupt 1', `answer ${WORKER_COMPUTE_TMP_FN}`, 'destroy']);
    // Nothing to load
    calls.length = 0;
    await expect(host.unary(WORKER_COMPUTE_TMP_FN, BODY, CONTEXT)).resolves.toEqual(new Uint8Array([1]));
    expect(calls).toEqual([`imports ${WORKER_COMPUTE_TMP_FN}`, `answer ${WORKER_COMPUTE_TMP_FN}`, 'destroy']);
    calls.length = 0;
    await expect(errorOf(host.unary(WORKER_COMPUTE_TMP_FN, BODY, CONTEXT))).resolves.toMatchObject({ code: Code.INTERNAL });
    expect(calls).toEqual([`imports ${WORKER_COMPUTE_TMP_FN}`, 'no interrupt', 'load import missing\n', 'interrupt 1']);
  });

  it("answers the analyser's calls with the module's text, loading no package", async () => {
    const { py, calls } = fakePyodide({ imports: ['import pandas\n'], answer: [0, '{"schemaVersion":1}'] });
    const host = pyodideHost({ scope: { Date }, load: async () => py });
    await host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);
    calls.length = 0;

    const data = new Uint8Array([1, 2, 3]);
    await expect(host.unary(ANALYZE_CODE, { name: 'a.ipynb', data }, CONTEXT)).resolves.toBe('{"schemaVersion":1}');
    await expect(host.unary(READ_CODE, { name: 'a.ipynb', data, steps: ['cell-2'] }, CONTEXT)).resolves.toBe('{"schemaVersion":1}');
    // A project's zip, and a file in it
    await expect(host.unary(ANALYZE_PROJECT, { name: 'p.zip', data }, CONTEXT)).resolves.toBe('{"schemaVersion":1}');
    await expect(host.unary(READ_CODE, { name: 'p.zip', data, member: 'p/a.py' }, CONTEXT)).resolves.toBe('{"schemaVersion":1}');
    await expect(host.unary(READ_SHEET, { name: 'a.xlsx', data, ranges: ['Orders!A1:D20'] }, CONTEXT)).resolves.toBe('{"schemaVersion":1}');
    await expect(host.unary(SHEET_TABLES, { name: 'a.xlsx', data }, CONTEXT)).resolves.toBe('{"schemaVersion":1}');
    expect(calls).toEqual([
      `code ${ANALYZE_CODE} a.ipynb 3 "every step"`, 'destroy', `code ${READ_CODE} a.ipynb 3 ["cell-2"]`, 'destroy',
      `code ${ANALYZE_PROJECT} p.zip 3 "every step"`, 'destroy', `code ${READ_CODE} p.zip 3 "every step" in p/a.py`, 'destroy',
      `code ${READ_SHEET} a.xlsx 3 "every step" ["Orders!A1:D20"]`, 'destroy', `code ${SHEET_TABLES} a.xlsx 3 "every step"`, 'destroy',
    ]);

    for (const body of [
      new Uint8Array(), { name: 'a.py' }, { name: 'a.py', data: [1] }, { name: 'a.py', data, steps: [1] }, { name: 'a.py', data, steps: 'x' },
      { name: 'p.zip', data, member: 1 }, { name: 'p.zip', data, member: null }, { name: 'a.xlsx', data, ranges: 'A1' },
    ]) {
      await expect(errorOf(host.unary(READ_CODE, body, CONTEXT))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    }
    expect(calls).toHaveLength(12);

    const refused = fakePyodide({ answer: [Code.INVALID_ARGUMENT, 'a.ipynb is in nbformat 3'] });
    const other = pyodideHost({ scope: { Date }, load: async () => refused.py });
    await expect(errorOf(other.unary(ANALYZE_CODE, { name: 'a.ipynb', data }, CONTEXT))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
    await other.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);
    await expect(errorOf(other.unary(ANALYZE_CODE, { name: 'a.ipynb', data }, CONTEXT))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: 'a.ipynb is in nbformat 3',
    });
    expect(refused.calls.at(-1)).toBe('destroy');
  });

  it("writes data files through the module, loading no package, and fails as the module does", async () => {
    const { py, calls } = fakePyodide({ imports: ['import pandas\n'], answer: [0, undefined] });
    const host = pyodideHost({ scope: { Date }, load: async () => py });
    const files = { files: [{ path: 'sales/Orders.csv', data: new Uint8Array(3) }, { path: 'a.txt', data: new Uint8Array() }] };
    await expect(errorOf(host.unary(PUT_DATA_FILES, files, CONTEXT))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
    await host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);
    calls.length = 0;

    await expect(host.unary(PUT_DATA_FILES, files, CONTEXT)).resolves.toEqual({});
    await expect(host.unary(PUT_DATA_FILES, { files: [], remove: ['a.txt', 'old/b.csv'] }, CONTEXT)).resolves.toEqual({});
    expect(calls).toEqual(['put sales/Orders.csv 3, a.txt 0; remove ', 'destroy', 'put ; remove a.txt, old/b.csv', 'destroy']);
    for (const body of [
      new Uint8Array(), {}, { files: {} }, { files: [{ path: 'a.csv' }] }, { files: [{ path: 1, data: new Uint8Array() }] }, { files: [null] },
      { files: [], remove: 'a.csv' }, { files: [], remove: [1] },
    ]) {
      await expect(errorOf(host.unary(PUT_DATA_FILES, body, CONTEXT))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    }
    expect(calls).toHaveLength(4);

    const refused = fakePyodide({ answer: [Code.INVALID_ARGUMENT, "'../a.csv' isn't a data file's path, such as sales/Orders.csv"] });
    const other = pyodideHost({ scope: { Date }, load: async () => refused.py });
    await other.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);
    await expect(errorOf(other.unary(PUT_DATA_FILES, { files: [{ path: '../a.csv', data: new Uint8Array() }] }, CONTEXT))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "'../a.csv' isn't a data file's path, such as sales/Orders.csv",
    });
  });

  it("writes Start's packages through the module before Start answers, and fails Start as the module does", async () => {
    const { py, calls } = fakePyodide({ answer: [0, undefined] });
    const host = pyodideHost({ scope: { Date }, load: async () => py });
    const packages = [{ path: 'rates/fx/helpers.py', data: new Uint8Array(4) }, { path: 'rates/fx/own.py', data: new Uint8Array(2) }];
    await expect(host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/', packages }, CONTEXT)).resolves.toEqual({});
    expect(calls).toEqual(['zone check', `import ${HOST_MODULE}`, 'packages rates/fx/helpers.py 4, rates/fx/own.py 2', 'destroy']);

    for (const bad of [{}, [{ path: 'a.py' }], [{ path: 1, data: new Uint8Array() }], [null]]) {
      const unused = pyodideHost({ scope: { Date }, load: async () => py });
      await expect(errorOf(unused.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/', packages: bad }, CONTEXT))).resolves.toMatchObject({
        code: Code.INVALID_ARGUMENT,
      });
    }
    expect(calls).toHaveLength(4);

    const refused = fakePyodide({ answer: [Code.INVALID_ARGUMENT, "'../a.py' isn't a package file's path, such as rates/fx/helpers.py"] });
    const other = pyodideHost({ scope: { Date }, load: async () => refused.py });
    await expect(errorOf(other.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/', packages: [{ path: '../a.py', data: new Uint8Array() }] }, CONTEXT)))
      .resolves.toMatchObject({ code: Code.INVALID_ARGUMENT, message: "'../a.py' isn't a package file's path, such as rates/fx/helpers.py" });
  });

  it("writes the default libraries' packages with a git library's in one call before any brick, whose call then loads only what the module names, in one round", async () => {
    // The module names no library for a brick whose library Start's packages hold: its modules import from them
    const { py, calls } = fakePyodide({ imports: ['import scipy\n', 'import scipy\n'], loads: { 'import scipy\n': ['scipy'] }, answer: [0, new Uint8Array([1])] });
    const host = pyodideHost({ scope: { Date }, load: async () => py });
    const packages = [
      { path: 'examples/__init__.py', data: new Uint8Array(1) }, { path: 'examples/data/prices.csv', data: new Uint8Array(3) },
      { path: 'pyproject.toml', data: new Uint8Array(2) }, { path: 'rates/fx.py', data: new Uint8Array(4) },
    ];
    await expect(host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/', packages }, CONTEXT)).resolves.toEqual({});
    expect(calls).toEqual([
      'zone check', `import ${HOST_MODULE}`, 'packages examples/__init__.py 1, examples/data/prices.csv 3, pyproject.toml 2, rates/fx.py 4', 'destroy',
    ]);
    calls.length = 0;
    await expect(host.unary(WORKER_COMPUTE, BODY, CONTEXT)).resolves.toEqual(new Uint8Array([1]));
    expect(calls).toEqual([`imports ${WORKER_COMPUTE}`, 'load import scipy\n', `imports ${WORKER_COMPUTE}`, `answer ${WORKER_COMPUTE}`, 'destroy']);
  });

  it("answers ScanCode with the module's text, the files' imports checked against the lock and the modules it adds, loading no package", async () => {
    const { py, calls } = fakePyodide({ imports: ['import pandas\n'], answer: [0, '{"schemaVersion":1,"files":[],"hosts":[]}'] });
    const host = pyodideHost({ scope: { Date }, load: async () => py });
    const files = [{ path: 'prices/load.py', text: 'import yfinance\n' }, { path: 'prices/clean.py', text: 'import pandas\n' }];
    await expect(errorOf(host.unary(SCAN_CODE, { files }, CONTEXT))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
    await host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);
    calls.length = 0;

    await expect(host.unary(SCAN_CODE, { files }, CONTEXT)).resolves.toBe('{"schemaVersion":1,"files":[],"hosts":[]}');
    await host.unary(SCAN_CODE, { files: files.slice(0, 1), modules: ['helpers'] }, CONTEXT);
    expect(calls).toEqual([
      'scan ["prices/load.py","prices/clean.py"] ["import yfinance\\n","import pandas\\n"] ["pandas","sklearn","sklearn_extra"]', 'destroy',
      'scan ["prices/load.py"] ["import yfinance\\n"] ["pandas","sklearn","sklearn_extra","helpers"]', 'destroy',
    ]);

    for (const body of [{}, { files: 'a.py' }, { files: [{ path: 'a.py', data: new Uint8Array() }] }, { files: [{ text: '' }] }, { files, modules: 'pandas' }, { files, modules: [1] }]) {
      await expect(errorOf(host.unary(SCAN_CODE, body, CONTEXT))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    }
    expect(calls).toHaveLength(4);

    const failing = fakePyodide({ answer: [Code.INTERNAL, 'RecursionError'] });
    const other = pyodideHost({ scope: { Date }, load: async () => failing.py });
    await other.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);
    await expect(errorOf(other.unary(SCAN_CODE, { files }, CONTEXT))).resolves.toMatchObject({ code: Code.INTERNAL, message: 'RecursionError' });
  });

  it("gives the module the lock it started from, and fails a call whose import the environment refuses before loading anything", async () => {
    const refusal = "No module named 'matplotlib': it isn't in dagboard.ai's environment";
    const { py, calls, locks } = fakePyodide({ imports: [[Code.FAILED_PRECONDITION, refusal]], answer: [0, new Uint8Array()] });
    const host = pyodideHost({ scope: { Date }, load: async () => py });
    await host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);
    expect(locks.map((lock) => JSON.parse(lock) as unknown)).toEqual([{
      pandas: { imports: ['pandas'], depends: [] }, 'scikit-learn': { imports: ['sklearn', 'sklearn_extra'], depends: ['pandas'] },
    }]);
    calls.length = 0;
    await expect(errorOf(host.unary(WORKER_COMPUTE_TMP_FN, BODY, CONTEXT))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION, message: refusal });
    expect(calls).toEqual([`imports ${WORKER_COMPUTE_TMP_FN}`]);
  });

  it("fails a call with the module's status, or when the packages its code imports don't load", async () => {
    const notFound = fakePyodide({ answer: [Code.NOT_FOUND, "\"Missing function 'geo.missing'\""] });
    const host = pyodideHost({ scope: { Date }, load: async () => notFound.py });
    await host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);
    await expect(errorOf(host.unary(WORKER_COMPUTE, BODY, CONTEXT))).resolves.toMatchObject({
      code: Code.NOT_FOUND, message: "\"Missing function 'geo.missing'\"",
    });
    expect(notFound.calls.at(-1)).toBe('destroy');

    const missing = fakePyodide({ imports: ['import missing\n'], answer: [0, new Uint8Array()] });
    const other = pyodideHost({ scope: { Date }, load: async () => missing.py });
    await other.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);
    await expect(errorOf(other.unary(WORKER_COMPUTE_TMP_FN, BODY, CONTEXT))).resolves.toMatchObject({
      code: Code.INTERNAL, message: 'could not load the packages the brick imports: No known package with name missing',
    });
  });

  it('fails the call Pyodide fails in UNAVAILABLE, and every later one without making it', async () => {
    const { py, calls } = fakePyodide({ answer: [0, new Uint8Array()], fails: true });
    const host = pyodideHost({ scope: { Date }, load: async () => py });
    await host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);
    calls.length = 0;

    await expect(errorOf(host.unary(WORKER_COMPUTE, BODY, CONTEXT))).resolves.toMatchObject({
      code: Code.UNAVAILABLE, message: "Pyodide failed: access to a null reference (evaluating '__pyproxy_apply(t,e,n,o,s)')",
    });
    await expect(errorOf(host.unary(WORKER_COMPUTE, BODY, CONTEXT))).resolves.toMatchObject({
      code: Code.UNAVAILABLE, message: 'Pyodide failed in this worker before',
    });
    await expect(errorOf(host.unary(READ_CODE, { name: 'a.py', data: new Uint8Array(1) }, CONTEXT))).resolves.toMatchObject({ code: Code.UNAVAILABLE });
    expect(calls).toEqual([`imports ${WORKER_COMPUTE}`, `answer ${WORKER_COMPUTE}`]);
  });

  it('fails the call UNAVAILABLE on the error Pyodide marks as its failure, where its API still works', async () => {
    const { py } = fakePyodide({ answer: [0, new Uint8Array()], fails: 'marked' });
    const host = pyodideHost({ scope: { Date }, load: async () => py });
    await host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);

    await expect(errorOf(host.unary(WORKER_COMPUTE, BODY, CONTEXT))).resolves.toMatchObject({
      code: Code.UNAVAILABLE, message: "Pyodide failed: access to a null reference (evaluating '__pyproxy_apply(t,e,n,o,s)')",
    });
  });

  it('fails Start UNAVAILABLE where Pyodide fails while starting, as it did in WebKit importing the host module', async () => {
    const { py } = fakePyodide({ answer: [0, new Uint8Array()], failsStarting: true });
    const host = pyodideHost({ scope: { Date }, load: async () => py });

    await expect(errorOf(host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT))).resolves.toMatchObject({
      code: Code.UNAVAILABLE, message: "Pyodide failed while starting: access to a null reference (evaluating '__pyproxy_apply(t,e,n,o,s)')",
    });
  });

  it("fails Start, or the call whose packages' library stalled, UNAVAILABLE once a WebAssembly call has stalled, and every later call", async () => {
    const stall = 'could not load pyodide-host: failed to instantiate wasm: _multiarray_umath.so: Error: WebAssembly.instantiate of 2048 KiB gave no answer in 30 s';
    let stalled = false;
    const starting = pyodideHost({ scope: { Date }, failed: () => stalled, load: async () => {
      stalled = true;
      throw new Error(stall);
    } });
    await expect(errorOf(starting.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT))).resolves.toMatchObject({
      code: Code.UNAVAILABLE, message: `Pyodide failed while starting: ${stall}`,
    });

    stalled = false;
    const { py, calls } = fakePyodide({ imports: ['import missing\n'], answer: [0, new Uint8Array()] });
    py.loadPackagesFromImports = async (code, options) => {
      calls.push(`load ${code}`);
      stalled = true;
      options?.errorCallback?.('The following error occurred while loading scipy: failed to instantiate wasm');
      return [];
    };
    const host = pyodideHost({ scope: { Date }, failed: () => stalled, load: async () => py });
    await host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);
    await expect(errorOf(host.unary(WORKER_COMPUTE_TMP_FN, BODY, CONTEXT))).resolves.toMatchObject({
      code: Code.UNAVAILABLE,
      message: 'Pyodide failed: could not load the packages the brick imports: The following error occurred while loading scipy: failed to instantiate wasm',
    });
    await expect(errorOf(host.unary(WORKER_COMPUTE, BODY, CONTEXT))).resolves.toMatchObject({
      code: Code.UNAVAILABLE, message: 'Pyodide failed in this worker before',
    });
  });

  it('says what it is doing, and for how long, for a test to say where a worker stalled', async () => {
    const { py } = fakePyodide({ imports: ['import numpy\n'], answer: [0, new Uint8Array([1])] });
    let loaded = (): void => {};
    const host = pyodideHost({ scope: { Date }, load: () => new Promise((resolve) => {
      loaded = () => resolve(py);
    }) });
    expect(host.state()).toBe('waiting for Start for 0 s');

    const start = host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);
    expect(host.state()).toBe('starting Pyodide for 0 s');
    loaded();
    await start;
    expect(host.state()).toBe(`idle after ${START_RUNTIME_WORKER} for 0 s`);

    const call = host.unary(WORKER_COMPUTE_TMP_FN, BODY, CONTEXT);
    expect(host.state()).toBe(`answering ${WORKER_COMPUTE_TMP_FN} for 0 s`);
    await call;
    expect(host.state()).toBe(`idle after ${WORKER_COMPUTE_TMP_FN} for 0 s`);
    await errorOf(host.unary(WORKER_COMPUTE, { request: {} }, CONTEXT));
    expect(host.state()).toBe(`idle after ${WORKER_COMPUTE} failed: ${WORKER_COMPUTE} takes its request in binary protobuf, as a Uint8Array for 0 s`);
  });

  it('serves the four methods only after Start, in bytes, and fails a start that fails as INTERNAL', async () => {
    const host = pyodideHost({ scope: { Date }, load: async () => {
      throw new Error('Traceback (most recent call last):\n  File "<exec>", line 1\nModuleNotFoundError: No module named \'bridge_core\'\n');
    } });
    await expect(errorOf(host.unary(WORKER_COMPUTE, BODY, CONTEXT))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
    await expect(errorOf(host.unary('mq.faasd.WorkerService/GetEnvironment', BODY, CONTEXT))).resolves.toMatchObject({ code: Code.UNIMPLEMENTED });
    await expect(errorOf(host.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT))).resolves.toMatchObject({
      code: Code.INTERNAL, message: "could not start Pyodide: ModuleNotFoundError: No module named 'bridge_core'",
    });
    expect(() => host.stream(WORKER_COMPUTE, BODY, CONTEXT)).toThrow(RpcError);

    const { py } = fakePyodide({ answer: [0, new Uint8Array()] });
    const started = pyodideHost({ scope: { Date }, load: async () => py });
    await started.unary(START_RUNTIME_WORKER, { assets: 'https://app.test/' }, CONTEXT);
    await expect(errorOf(started.unary(WORKER_COMPUTE, { request: {} }, CONTEXT))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
  });
});

describe('serveConnections', () => {
  it('serves the handler on the port a CONNECT message brings, and ignores other messages', async () => {
    const scope = new EventTarget();
    serveConnections(scope as Scope, { unary: async (method) => ({ method }), stream: async function* () {} });
    const { port1, port2 } = new MessageChannel();
    scope.dispatchEvent(new MessageEvent('message', { data: 'hello', ports: [port2] }));
    scope.dispatchEvent(new MessageEvent('message', { data: CONNECT, ports: [port2] }));
    const client = new Client(port1);
    await expect(client.unary('Ping', {})).resolves.toEqual({ method: 'Ping' });
    client.close();
    port1.close();
    port2.close();
  });

  it('prestarts the handler on a Prestart message with its assets, and ignores one without', () => {
    const scope = new EventTarget();
    const prestarts: string[] = [];
    serveConnections(scope as Scope, { unary: async () => ({}), stream: async function* () {}, prestart: (assets) => prestarts.push(assets) });
    scope.dispatchEvent(new MessageEvent('message', { data: { kind: PRESTART } }));
    scope.dispatchEvent(new MessageEvent('message', { data: { kind: PRESTART, assets: 'https://app.test/' } }));
    expect(prestarts).toEqual(['https://app.test/']);

    const plain = new EventTarget();
    serveConnections(plain as Scope, { unary: async () => ({}), stream: async function* () {} });
    expect(() => plain.dispatchEvent(new MessageEvent('message', { data: { kind: PRESTART, assets: 'https://app.test/' } }))).not.toThrow();
  });
});
