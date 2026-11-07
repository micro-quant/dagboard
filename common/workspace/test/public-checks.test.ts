// The checks of what a public repo holds, each run as its command in a sample repo: the comment
// check (comments.mjs), the licence check (licences.mjs) and the hygiene scan (hygiene.mjs). The
// terms they look for are built from parts here, so that this file doesn't hold them itself.
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { json, node, tree } from '../test-tree.mjs';

const script = (name: string) => fileURLToPath(new URL(`../${name}`, import.meta.url));

/** A sample repo whose files git tracks, or, with git false, a plain folder. */
const repo = (files: Record<string, string>, git = true) => {
  const root = tree(files);
  if (git) {
    execFileSync('git', ['init', '--quiet'], { cwd: root });
    execFileSync('git', ['add', '--all'], { cwd: root });
  }
  return root;
};

/** Runs a script with more variables in its environment. */
const run = (path: string, args: string[], cwd: string, env: Record<string, string>) =>
  new Promise<{ code: number; output: string }>((resolve) => {
    execFile(process.execPath, [path, ...args], { cwd, env: { ...process.env, ...env } }, (error, stdout, stderr) => {
      resolve({ code: error ? Number(error.code ?? 1) : 0, output: stdout + stderr });
    });
  });

const issue = `${'#'}12`;
const step = ['W', '4'].join('');

describe('the comment check', () => {
  test('fails on each hit in the files git tracks, by file and line, and leaves untracked files', async () => {
    const root = repo({ 'common/a.ts': `export const a = 1;\n// The a package (${issue})\n`, 'README.md': `Plan ${step}\n` });
    execFileSync('git', ['rm', '--cached', '--quiet', 'README.md'], { cwd: root });
    const { code, output } = await node(script('comments.mjs'), [], root);
    expect(code).toBe(1);
    expect(output).toContain(`common/a.ts:2: a reference to an issue or a pull request, ${issue}: `);
    expect(output).not.toContain('README.md');
  });

  test('checks only the files under the paths it is given, and passes when they are clean', async () => {
    const root = repo({ 'common/a.ts': `// The a package (${issue})\n`, 'singleuser/b.ts': '// The b package\n' });
    expect(await node(script('comments.mjs'), ['singleuser'], root)).toMatchObject({ code: 0 });
  });

  test('reads every file outside a git repo, but those in node_modules and hidden folders', async () => {
    const root = repo({ 'a.md': `Plan ${step}\n`, 'node_modules/x/b.md': `Plan ${step}\n`, '.cache/c.md': `Plan ${step}\n` }, false);
    const { code, output } = await node(script('comments.mjs'), [], root);
    expect(code).toBe(1);
    expect(output).toContain(`a.md:1: a plan step code, ${step}`);
    expect(output).not.toMatch(/b\.md|c\.md/);
  });
});

describe('the licence check', () => {
  const lock = (licence: string) =>
    json({
      packages: {
        '': { devDependencies: { tool: '1.0.0' } },
        'common/a': { dependencies: { chart: '2.0.0' } },
        'node_modules/tool': { version: '1.0.0', license: 'MIT' },
        'node_modules/chart': { version: '2.0.0', license: licence },
      },
    });

  test("passes the repo's workspaces' packages and its requirements when their licences are allowed", async () => {
    const root = repo({ 'package-lock.json': lock('Apache-2.0'), 'userlibs/a/requirements.txt': 'numpy==2.4.6\n' });
    const { code, output } = await node(script('licences.mjs'), [], root);
    expect(output).toContain("The repo's 3 packages are under allowed licences.");
    expect(code).toBe(0);
  });

  test('fails on an npm package under a licence it refuses, and a Python package it has no licence for, outside tests', async () => {
    const root = repo({
      'package-lock.json': lock('LicenseRef-Commercial'),
      'userlibs/a/requirements.txt': 'unknown-package==1.0\n',
      'userlibs/a/tests/requirements.txt': 'other-package==1.0\n',
      '.venv/requirements.txt': 'other-package==1.0\n',
    });
    const { code, output } = await node(script('licences.mjs'), [], root);
    expect(code).toBe(1);
    expect(output).toContain('npm chart 2.0.0 (node_modules/chart): "LicenseRef-Commercial", which isn\'t allowed');
    expect(output).toContain('python unknown-package 1.0 (userlibs/a/requirements.txt)');
    expect(output).not.toContain('other-package');
  });
});

describe('the hygiene scan', () => {
  const closed = ['multi', 'user/'].join('');
  const address = ['ops', 'microquant.io'].join('@');
  const host = ['api', 'run', 'app'].join('.');
  const link = (name: string) => ['github.com', 'micro-quant', name].join('/');

  test('fails on a path into the closed-source code, an address at the domains, a private host and a private repo', async () => {
    const root = repo({
      'singleuser/a.ts': `// as ${closed}x does, for ${address}, at ${host}\n`,
      'README.md': `See ${link('other')}, and ${link('sample')} and ${link('samples')}\n`,
    });
    const { code, output } = await run(script('hygiene.mjs'), ['--repo', 'micro-quant/sample'], root, {});
    expect(code).toBe(1);
    for (const term of [closed, address, host, link('other')]) expect(output).toContain(`: ${term}\n`);
    expect(output).not.toMatch(/micro-quant\/samples?\n/);
  });

  test("names ARTIFACT_SCAN_TERMS' terms by their place, hides them, and passes a clean repo", async () => {
    const root = repo({ 'a.ts': '// Built for Acme\n' });
    const found = await run(script('hygiene.mjs'), ['--repo', 'o/r'], root, { ARTIFACT_SCAN_TERMS: 'other,acme' });
    expect(found.code).toBe(1);
    expect(found.output).toContain('a.ts: ARTIFACT_SCAN_TERMS: term 2');
    expect(found.output).not.toMatch(/acme/i);
    expect(await run(script('hygiene.mjs'), ['--repo', 'o/r'], root, { ARTIFACT_SCAN_TERMS: '' })).toMatchObject({ code: 0 });
  });

  test('needs the repo the files are published in', async () => {
    expect(await run(script('hygiene.mjs'), [], repo({}), {})).toMatchObject({ code: 2 });
  });
});
