// What the assets hold (build/plan.ts), without building them: src/packages.json lists it for the
// runtime catalogue, so a change to the plan that no build wrote fails here; the wheels come from
// bridge-core, the host and the allow-list's sdists, and no brick library; the release's packages
// are the managed environment's base and allow-list, with the lock's changes; the environment
// declares no library's packages; and each library of the default library's release declares, and
// depends on in Pyodide, only packages the assets hold, so its bricks run from its source's code.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ANALYTICS_PACKAGES, BRIDGE_CORE_PACKAGES, LIBRARY_PACKAGES, lockFile, pyodideDependencies, SDISTS, sdistsFor, withDependencies,
} from '@microquant/bridge-core-pyodide';
import { isEnvironmentRelease, PYENV_FILE, readPyenv, readPyproject } from '@microquant/contracts/repo-layout';
import { describe, expect, it } from 'vitest';
import { parseArgs } from '../build/assets.ts';
import { releasedLibraries } from '../build/library.ts';
import {
  ALLOWED_PACKAGES, allowedSdists, BASE_PACKAGES, environment, ENVIRONMENT_RELEASE, lazyPackages, NEVER_ALLOWED, OVERRIDES, PACKAGE, plannedPackages, projectValue,
  releaseEntries, RELEASE_PACKAGES, thirdPartyPackages, upgrades, UPGRADES, wheels,
} from '../build/plan.ts';
import { isPythonEnvironment, packageUrls, undeclarable } from '../src/environment.ts';
import { defaultPython } from '../build/python.ts';
import packages from '../src/packages.json' with { type: 'json' };

describe('the assets plan', () => {
  it('lists the packages that src/packages.json lists, as the last build wrote it', () => {
    expect(packages).toEqual(plannedPackages());
  });

  it("builds bridge-core with the *_pb2 modules, the host's module and the allow-list's sdists, and no brick library", () => {
    const [bridgeCore, host, ...rest] = wheels();
    expect(bridgeCore).toMatchObject({ name: 'bridge-core', depends: ['numpy', 'pandas', 'protobuf'] });
    expect(Object.keys(bridgeCore!.add!)).toEqual(expect.arrayContaining(['faasd_pb2.py', 'wire_types_pb2.py']));
    expect(host).toMatchObject({ name: 'pyodide-host', version: '0.1.0', depends: ['bridge-core'], folder: `${PACKAGE}/py` });

    expect(rest.every((wheel) => wheel.folder === undefined && wheel.sdist !== undefined)).toBe(true);
    expect(plannedPackages().map(({ name }) => name)).not.toEqual(expect.arrayContaining(['microquant-brickutils']));
    expect(plannedPackages().map(({ name }) => name)).not.toEqual(expect.arrayContaining(['microquant-examples']));
    expect(rest.filter((wheel) => wheel.sdist !== undefined).map(({ name, version }) => `${name} ${version}`)).toEqual(['ta 0.11.0']);
    expect(rest.every((wheel) => wheel.depends.join() === 'numpy,pandas')).toBe(true);
  });

  it("builds the upgrades from their sdists in place of the release's builds, which requests still depends on", () => {
    expect(upgrades().map(({ name, version, depends, sdist }) => `${name} ${version} [${depends.join()}] ${sdist === UPGRADES.find((u) => u.name === name)}`))
      .toEqual(['certifi 2026.10.23 [] true', 'idna 3.20 [] true', 'urllib3 2.8.0 [] true']);
    const entries = releaseEntries();
    for (const { name } of UPGRADES) {
      expect(entries.map((entry) => entry.name)).not.toContain(name);
    }
    expect(entries.find((entry) => entry.name === 'requests')?.depends).toEqual(expect.arrayContaining(['certifi', 'idna', 'urllib3']));
    expect(plannedPackages()).toEqual(expect.arrayContaining(UPGRADES.map(({ name, version }) => ({ name, version }))));
  });

  it("lists for the scan what the assets take from the release and PyPI, and none of the wheels built from this repository's folders", () => {
    const names = thirdPartyPackages().map(({ name }) => name);
    expect(names).toEqual(expect.arrayContaining(['certifi', 'numpy', 'pyarrow', 'requests', 'ta', 'urllib3']));
    for (const own of wheels().filter((wheel) => wheel.sdist === undefined)) {
      expect(names).not.toContain(own.name);
    }
    expect(names).not.toContain('matplotlib');
    expect(names).not.toContain('pillow');
    expect(thirdPartyPackages().find(({ name }) => name === 'certifi')?.version).toBe('2026.10.23');
  });

  it("keeps the base's and the allow-list's packages, without micropip, and networkx without what it depends on", () => {
    expect(RELEASE_PACKAGES).not.toContain('micropip');
    const names = releaseEntries().map((entry) => entry.name);
    expect(names).toEqual(expect.arrayContaining(['numpy', 'pandas', 'protobuf', 'scipy', 'networkx', 'requests', 'tzdata']));
    expect(names).toEqual(expect.arrayContaining(['statsmodels', 'patsy', 'scikit-learn', 'joblib', 'threadpoolctl']));
    for (const left of ['micropip', 'matplotlib', 'pytest', 'setuptools']) {
      expect(names).not.toContain(left);
    }
    expect(releaseEntries().find((entry) => entry.name === 'networkx')?.depends).toEqual([]);
    expect(releaseEntries().find((entry) => entry.name === 'tzdata')?.imports).toEqual(OVERRIDES.tzdata!.imports);
  });

  it('leaves to their first import the allow-list and what it depends on, but the base', () => {
    expect(lazyPackages().sort()).toEqual([
      'cachetools', 'certifi', 'charset-normalizer', 'idna', 'joblib', 'networkx', 'packaging', 'patsy', 'pyarrow', 'pyodide-unix-timezones',
      'python-calamine', 'requests', 'scikit-learn', 'scipy', 'statsmodels', 'threadpoolctl', 'tzdata', 'urllib3',
    ]);
  });

  it('keeps the base to numpy, pandas and protobuf, and the allow-list to what Pyodide or a pinned sdist builds, with nothing for plotting, UI or PyPI', () => {
    expect(BASE_PACKAGES).toEqual(['numpy', 'pandas', 'protobuf']);
    const lock = lockFile();
    for (const name of ALLOWED_PACKAGES) {
      expect(lock.packages[name] !== undefined || SDISTS.some((sdist) => sdist.name === name), name).toBe(true);
    }
    const shipped = [...releaseEntries().map(({ name }) => name), ...ALLOWED_PACKAGES];
    for (const never of NEVER_ALLOWED) {
      expect(shipped).not.toContain(never);
    }
    expect(NEVER_ALLOWED).toEqual(['micropip', 'matplotlib', 'seaborn', 'plotly', 'bokeh', 'altair', 'ipywidgets']);
    // What the libraries and the analytics need, as bridge-core-pyodide fetches it
    expect(ALLOWED_PACKAGES).toEqual(expect.arrayContaining([...LIBRARY_PACKAGES.filter((name) => name !== 'micropip'), ...ANALYTICS_PACKAGES]));
    // Pyodide's networkx depends on matplotlib, which the assets' lock drops
    expect(withDependencies(lock, ['networkx']).map(({ name }) => name)).toContain('matplotlib');
  });

  it("lists in the environment the base and the allow-list, and no library's declaration, which comes with Start", () => {
    const env = environment();
    expect(isPythonEnvironment(env)).toBe(true);
    expect(env).toEqual({ release: ENVIRONMENT_RELEASE, base: BASE_PACKAGES, packages: ALLOWED_PACKAGES, libraries: {}, never: NEVER_ALLOWED });
    expect(isEnvironmentRelease(ENVIRONMENT_RELEASE)).toBe(true);
    expect(ENVIRONMENT_RELEASE).not.toBe('py-2026.10');
    expect(isPythonEnvironment({ ...env, release: undefined })).toBe(true);
    expect(isPythonEnvironment({ ...env, release: 2026 })).toBe(false);
    expect(undeclarable(env, ['scipy', 'matplotlib', 'seaborn'])).toEqual(['matplotlib', 'seaborn']);
    // A base package is in the environment, so a library may declare it
    expect(undeclarable(env, ['numpy', 'pandas', 'protobuf', 'scipy'])).toEqual([]);
  });

  it("gives the files to fetch ahead for declared packages, with what they depend on but the base's, by their URLs", () => {
    const lock = {
      packages: {
        numpy: { file_name: 'numpy.whl', depends: [] },
        scipy: { file_name: 'scipy.whl', depends: ['numpy'] },
        'scikit-learn': { file_name: 'https://cdn.example/sklearn.whl', depends: ['scipy', 'joblib'] },
        joblib: { file_name: 'joblib.whl', depends: [] },
      },
    };
    const env = { base: ['numpy'], packages: ['scipy', 'scikit-learn'], libraries: {}, never: ['matplotlib'] };
    expect(packageUrls(lock, env, ['scikit-learn', 'missing'], 'https://app.example/pyodide/1/')).toEqual([
      'https://app.example/pyodide/1/joblib.whl', 'https://cdn.example/sklearn.whl', 'https://app.example/pyodide/1/scipy.whl',
    ]);
  });

  it("reads a string in pyproject.toml's [project] table only", () => {
    const text = '[build-system]\nname = "no"\n\n[project]\nname = "microquant-examples"\nversion = "0.1.0"  # pinned\n\n[tool.x]\nversion = "9"\n';
    expect(projectValue(text, 'name')).toBe('microquant-examples');
    expect(projectValue(text, 'version')).toBe('0.1.0');
    expect(() => projectValue(text, 'description')).toThrow('no description');
  });
});

describe("the default library's Python libraries", () => {
  const known = new Set([...BRIDGE_CORE_PACKAGES, ...LIBRARY_PACKAGES, ...SDISTS.map((s) => s.name)]);
  // A format-4 workspace declares its packages in pyenv.json, which agrees with its requirements.in;
  // a format-3 library in pyproject.toml: its optional packages in [tool.bricks], its dependencies in [project]
  const pyenv = (source: string) => (existsSync(join(source, PYENV_FILE)) ? readPyenv(readFileSync(join(source, PYENV_FILE), 'utf8')) : undefined);
  const pyenvPackages = (source: string) => Object.keys(pyenv(source)?.packages ?? {});
  const pyproject = (source: string) => readFileSync(join(source, 'pyproject.toml'), 'utf8');
  // A format-4 workspace's requirements.in, one requirement a line with its markers, as the dependencies of a pyproject.toml, which pip reads alike
  const requirementsProject = (source: string) => `[project]\ndependencies = [\n${readFileSync(join(source, 'requirements.in'), 'utf8').split('\n')
    .map((line) => line.replace(/#.*/, '').trim()).filter(Boolean).map((line) => `  ${JSON.stringify(line)},`).join('\n')}\n]\n`;

  it('are brickutils and examples', () => {
    expect(releasedLibraries().map(({ name }) => name)).toEqual(expect.arrayContaining(['brickutils', 'examples']));
  });

  it.each(releasedLibraries().map(({ name, source }) => [name, source]))('%s declares only packages the environment holds, whose sdists the assets build', (_, source) => {
    if (pyenv(source) !== undefined) {
      expect(undeclarable(environment(), pyenvPackages(source))).toEqual([]);
      expect(SDISTS.filter((sdist) => pyenvPackages(source).includes(sdist.name) && !allowedSdists().includes(sdist))).toEqual([]);
      return;
    }
    const text = pyproject(source);
    expect(undeclarable(environment(), readPyproject(text).packages)).toEqual([]);
    expect(sdistsFor(text).filter((sdist) => !allowedSdists().includes(sdist))).toEqual([]);
  });

  it.each(releasedLibraries().map(({ name, source }) => [name, source]))("%s depends, in Pyodide, only on bridge-core-pyodide's packages and sdists", (_, source) => {
    const dependencies = pyodideDependencies(pyenv(source) === undefined ? pyproject(source) : requirementsProject(source));
    expect(dependencies.length).toBeGreaterThan(0);
    expect(dependencies.filter((dependency) => !known.has(dependency))).toEqual([]);
  });
});

describe("the build's arguments", () => {
  it('takes the python and the folder, from where npm was run', () => {
    expect(parseArgs([], '/w')).toEqual({ python: defaultPython(), out: `${PACKAGE}/dist` });
    expect(parseArgs(['--python', 'python3.14', '--out', 'out'], '/w')).toEqual({ python: 'python3.14', out: '/w/out' });
    expect(parseArgs(['--python', '.venv/bin/python'], '/w').python).toBe('/w/.venv/bin/python');
    expect(() => parseArgs(['--py', 'x'], '/w')).toThrow('Usage');
    expect(() => parseArgs(['--out'], '/w')).toThrow('Usage');
  });

  it('builds with python3.14 where it runs, else python3, which may be another version beside it', () => {
    expect(defaultPython((command) => command === 'python3.14')).toBe('python3.14');
    expect(defaultPython(() => false)).toBe('python3');
  });
});
