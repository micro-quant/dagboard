// The default library's release (build/library.ts), on files in a temporary folder: the
// libraries it plans, where its samples are, the checks of a release's manifest against
// the libraries, its R libraries' source packages, and the build, with a script in place
// of userlibs/release/release.py, and the R packages with release.py itself.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildRelease, buildRPackages, LIBRARY_RELEASE, libraryFolders, type Manifest, MANIFEST_FORMAT, plannedRLibraries, releasedLibraries, releasedRLibraries,
  releasedSamples, releaseRLibraries, releaseWheels, rLibraryFolder, type TreeSource,
} from '../build/library.ts';
import { defaultPython } from '../build/python.ts';

let root: string;
let source: TreeSource;

const library = (name: string, version: string) => {
  mkdirSync(join(root, 'py', name), { recursive: true });
  writeFileSync(join(root, 'py', name, 'pyproject.toml'), `[project]\nname = "microquant-${name}"\nversion = "${version}"\n\n[tool.bricks]\nname = "${name}"\n`);
};

const wheel = (name: string, version: string, data = name): Manifest['libraries'][number] & { wheel: string } => {
  const file = `microquant_${name}-${version}-py3-none-any.whl`;
  writeFileSync(join(root, 'out', file), data);
  return { name, distribution: `microquant-${name}`, wheel: file, sha256: createHash('sha256').update(data).digest('hex') };
};

const rLibrary = (version: string, name = 'rlib') => {
  mkdirSync(join(root, 'r', name, 'R'), { recursive: true });
  mkdirSync(join(root, 'r', name, 'inst', 'bricks'), { recursive: true });
  writeFileSync(join(root, 'r', name, 'DESCRIPTION'), `Package: ${name}\nVersion: ${version}\n`);
  writeFileSync(join(root, 'r', name, 'R', 'scale.R'), 'scale_by <- function(x, k) x * k\n');
  writeFileSync(join(root, 'r', name, 'inst', 'bricks', 'fit.R'), 'handle <- function(x) x\n');
};

// Its source package in out, as tar packs the folder, and its manifest entry
const rPackage = (name: string, version: string, folder = name): Manifest['libraries'][number] & { package: string } => {
  const file = `${name}_${version}.tar.gz`;
  expect(spawnSync('tar', ['-czf', join(root, 'out', file), '-C', join(root, 'r'), folder]).status).toBe(0);
  return { name, distribution: name, package: file, sha256: createHash('sha256').update(readFileSync(join(root, 'out', file))).digest('hex') };
};

const manifest = (libraries: Manifest['libraries'], version = '2026.10.1'): Manifest => ({
  format: MANIFEST_FORMAT, version, commit: 'c0ffee', dirty: false, previous: null, libraries, samples: [], bricks: { added: [], changed: [], removed: [] },
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'library-release-'));
  mkdirSync(join(root, 'out'));
  source = { kind: 'tree', script: join(root, 'release.py'), root, samples: root };
  library('examples', '2026.10.1');
  library('brickutils', '2026.10.1');
  mkdirSync(join(root, 'py', 'notes'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("the default library's release", () => {
  it("comes from this commit's libraries and samples, which userlibs/release/release.py releases", () => {
    expect(LIBRARY_RELEASE).toMatchObject({ kind: 'tree', script: expect.stringMatching(/\/userlibs\/release\/release\.py$/), root: expect.stringMatching(/\/userlibs$/) });
    expect(releasedSamples()).toMatch(/\/userlibs$/);
    expect(releasedSamples(source)).toBe(root);
  });

  it('holds each folder with a pyproject.toml, by name, at the version it carries', () => {
    expect(releasedLibraries(source)).toEqual([
      { name: 'brickutils', distribution: 'microquant-brickutils', version: '2026.10.1', source: join(root, 'py', 'brickutils') },
      { name: 'examples', distribution: 'microquant-examples', version: '2026.10.1', source: join(root, 'py', 'examples') },
    ]);
    writeFileSync(join(root, 'py', 'examples', 'pyproject.toml'), '[project]\nname = "microquant-examples"\nversion = "2026.10.1"\n');
    expect(() => releasedLibraries(source)).toThrow("pyproject.toml's [tool.bricks] table has no name");
  });

  it("holds the R libraries in r/, at the libraries' version, which release.py gives them too", () => {
    expect(releasedRLibraries(source)).toEqual([]);
    expect(plannedRLibraries(source)).toEqual([]);
    rLibrary('2026.10.1');
    expect(plannedRLibraries(source)).toEqual([{ name: 'rlib', version: '2026.10.1' }]);
    expect(releasedRLibraries(source).map(({ name, version, bricks }) => [name, version, bricks.map(({ path }) => path)])).toEqual([['rlib', '2026.10.1', ['fit']]]);
    rLibrary('0.1.0');
    expect(() => releasedRLibraries(source)).toThrow("The library's release is 2026.10.1, but its R libraries carry rlib 0.1.0: run userlibs/release/release.py bump");
  });

  it('finds a library in a folder of its own that holds it in both languages, <name>/py and <name>/r, as release.py does', () => {
    rLibrary('2026.10.1', 'rexamples');
    renameSync(join(root, 'py', 'examples'), join(root, 'examples-py'));
    renameSync(join(root, 'r', 'rexamples'), join(root, 'examples-r'));
    mkdirSync(join(root, 'examples'));
    renameSync(join(root, 'examples-py'), join(root, 'examples', 'py'));
    renameSync(join(root, 'examples-r'), join(root, 'examples', 'r'));
    expect(libraryFolders(root, 'py')).toEqual([join(root, 'py', 'brickutils'), join(root, 'examples', 'py')]);
    expect(libraryFolders(root, 'r')).toEqual([join(root, 'examples', 'r')]);
    expect(releasedLibraries(source).map(({ name, source: folder }) => [name, folder])).toEqual([
      ['brickutils', join(root, 'py', 'brickutils')], ['examples', join(root, 'examples', 'py')],
    ]);
    expect(plannedRLibraries(source)).toEqual([{ name: 'rexamples', version: '2026.10.1' }]);
    expect(releasedRLibraries(source).map(({ name }) => name)).toEqual(['rexamples']);
    expect(rLibraryFolder('rexamples', source)).toBe(join(root, 'examples', 'r'));
    expect(() => rLibraryFolder('rlib', source)).toThrow("The library's release has no R library rlib");
  });

  it("gives each library's wheel once the manifest holds those libraries, at their version, with those files", () => {
    const wheels = releaseWheels(manifest([wheel('brickutils', '2026.10.1'), wheel('examples', '2026.10.1')]), join(root, 'out'), releasedLibraries(source));
    expect(Object.fromEntries(wheels)).toEqual({
      'microquant-brickutils': join(root, 'out', 'microquant_brickutils-2026.10.1-py3-none-any.whl'),
      'microquant-examples': join(root, 'out', 'microquant_examples-2026.10.1-py3-none-any.whl'),
    });
  });

  it("refuses a manifest in another format, at another version, with a library more or less, or a wheel that isn't the one it names", () => {
    const planned = releasedLibraries(source);
    const both = () => [wheel('brickutils', '2026.10.1'), wheel('examples', '2026.10.1')];
    const out = join(root, 'out');
    expect(() => releaseWheels({ ...manifest(both()), format: 'library-release/2' }, out, planned)).toThrow('is library-release/2, not library-release/1');
    expect(() => releaseWheels(manifest(both(), '2026.10.2'), out, planned))
      .toThrow("The library's release holds microquant-brickutils 2026.10.2, microquant-examples 2026.10.2, not microquant-brickutils 2026.10.1, microquant-examples 2026.10.1");
    expect(() => releaseWheels(manifest([wheel('examples', '2026.10.1')]), out, planned)).toThrow('holds microquant-examples 2026.10.1, not');
    expect(() => releaseWheels(manifest([...both(), wheel('extra', '2026.10.1')]), out, planned)).toThrow('microquant-extra 2026.10.1, not');
    const [brickutils, examples] = both();
    writeFileSync(join(out, examples!.wheel), 'another build');
    expect(() => releaseWheels(manifest([brickutils!, examples!]), out, planned)).toThrow(`${join(out, examples!.wheel)} isn't the wheel the release's manifest names`);
    rmSync(join(out, examples!.wheel));
    expect(() => releaseWheels(manifest([brickutils!, examples!]), out, planned)).toThrow("isn't the wheel");
  });

  it("gives each R library from its source package once the manifest holds those R libraries, at their version, with those files", () => {
    rLibrary('2026.10.1');
    const out = join(root, 'out');
    const held = manifest([wheel('brickutils', '2026.10.1'), wheel('examples', '2026.10.1'), rPackage('rlib', '2026.10.1')]);
    // The same library as the tree's, and the wheels are the Python libraries' alone
    expect(releaseRLibraries(held, out, plannedRLibraries(source))).toEqual(releasedRLibraries(source));
    expect([...releaseWheels(held, out, releasedLibraries(source)).keys()]).toEqual(['microquant-brickutils', 'microquant-examples']);
    expect(releaseRLibraries(manifest([]), out, [])).toEqual([]);
  });

  it("refuses R libraries more or less, at another version, or a source package that isn't the one the manifest names or holds another", () => {
    rLibrary('2026.10.1');
    const out = join(root, 'out');
    const planned = plannedRLibraries(source);
    const rlib = rPackage('rlib', '2026.10.1');
    expect(() => releaseRLibraries(manifest([]), out, planned)).toThrow("The library's release holds the R libraries none, not rlib 2026.10.1");
    expect(() => releaseRLibraries(manifest([rlib], '2026.10.2'), out, planned)).toThrow('holds the R libraries rlib 2026.10.2, not rlib 2026.10.1');
    rLibrary('2026.10.1', 'other');
    expect(() => releaseRLibraries(manifest([rlib, rPackage('other', '2026.10.1')]), out, planned)).toThrow('holds the R libraries other 2026.10.1, rlib 2026.10.1, not rlib 2026.10.1');
    writeFileSync(join(out, rlib.package), 'another build');
    expect(() => releaseRLibraries(manifest([rlib]), out, planned)).toThrow(`${join(out, rlib.package)} isn't the R package the release's manifest names`);
    // A package whose folder is another library's
    const wrong = rPackage('rlib', '2026.10.1', 'other');
    expect(() => releaseRLibraries(manifest([wrong]), out, planned)).toThrow("has no rlib/DESCRIPTION, so it isn't the R library rlib's source package");
  });

  it("reads the R libraries in userlibs/ from the source packages release.py writes as they are in the tree", () => {
    const out = join(root, 'r-packages');
    const libraries = buildRPackages(defaultPython(), out);
    expect(libraries.map(({ name }) => name)).toEqual(plannedRLibraries().map(({ name }) => name));
    // What the hosts' builds write, byte for byte
    expect(JSON.stringify(libraries)).toBe(JSON.stringify(releasedRLibraries()));
  });

  it('builds with the script, its pip, and the changes since HEAD, which a shallow clone has, whether or not the version moved', () => {
    const python = defaultPython();
    writeFileSync(source.script, `import hashlib, json, os, sys
args = sys.argv[1:]
out = args[args.index("--out") + 1]
with open(os.path.join(${JSON.stringify(root)}, "args.json"), "w") as f:
    json.dump(args, f)
libraries = []
for name in ("brickutils", "examples"):
    wheel = f"microquant_{name}-2026.10.1-py3-none-any.whl"
    with open(os.path.join(out, wheel), "w") as f:
        f.write(name)
    libraries.append({"name": name, "distribution": f"microquant-{name}", "wheel": wheel, "sha256": hashlib.sha256(name.encode()).hexdigest()})
manifest = {"format": "library-release/1", "version": "2026.10.1", "commit": "c0ffee", "dirty": False, "previous": None, "libraries": libraries,
            "bricks": {"added": [], "changed": [], "removed": []}}
with open(os.path.join(out, "manifest.json"), "w") as f:
    json.dump(manifest, f)
`);
    const release = buildRelease(python, join(root, 'out'), source);
    expect(JSON.parse(readFileSync(join(root, 'args.json'), 'utf8'))).toEqual(['build', '--out', join(root, 'out'), '--python', python, '--since', 'HEAD']);
    expect(release.manifest?.version).toBe('2026.10.1');
    expect([...release.wheels.keys()]).toEqual(['microquant-brickutils', 'microquant-examples']);
    expect(release.rLibraries).toEqual([]);

    writeFileSync(source.script, 'import sys\nsys.exit("release.py: no")\n');
    expect(() => buildRelease(python, join(root, 'out'), source)).toThrow(`${python} ${source.script} build --out ${join(root, 'out')} --python ${python} --since HEAD failed: exit 1`);
  });
});
