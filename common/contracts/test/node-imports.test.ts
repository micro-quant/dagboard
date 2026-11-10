import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Node runs some of the package's consumers from their TypeScript, with no bundler, such as the
// account service's npm start. Node resolves an import as written, with no extension added, so
// every module the package exports, and every module those import, has to load that way too.
// Vitest's resolver adds the extension that Node doesn't, so only Node itself can show it.
const here = fileURLToPath(new URL('..', import.meta.url));
const { exports } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  exports: Record<string, string>;
};
const sharedModules = readdirSync(new URL('../shared/ts/', import.meta.url))
  .filter((file) => file.endsWith('_pb.ts'))
  .map((file) => `./shared/${file.replace(/_pb\.ts$/, '')}`);
// The modules the package exports by name, and the generated code's; the other patterns
// export data files, such as JSON schemas, which aren't modules
const modules = [...Object.keys(exports).filter((subpath) => !subpath.includes('*')), ...sharedModules].map(
  (subpath) => `@microquant/contracts${subpath.slice(1)}`,
);

describe("the package's modules under Node", () => {
  it('each load with Node from their TypeScript, as a consumer imports them', () => {
    const script = `
      const failed = [];
      for (const name of ${JSON.stringify(modules)}) {
        try { await import(name); } catch (error) { failed.push(name + ': ' + error.message.split('\\n')[0]); }
      }
      console.log(JSON.stringify(failed));
    `;
    const out = execFileSync(
      process.execPath,
      ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', '--input-type=module', '-e', script],
      { cwd: here, encoding: 'utf8' },
    );
    expect(modules.length).toBeGreaterThan(sharedModules.length);
    expect(JSON.parse(out)).toEqual([]);
  });
});
