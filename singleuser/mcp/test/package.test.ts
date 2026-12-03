// The npm package's manifest and licence files, as npm publishes them: the licence the repo's own
// LICENSE holds, the command that `npx @micro-quant/mcp` runs, the Node it needs, and where its
// source and issues are.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LEGAL_FILES } from '../build/mcpb.ts';

const PACKAGE = resolve(fileURLToPath(new URL('..', import.meta.url)));
const REPO = resolve(PACKAGE, '..', '..');
const manifest = JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8')) as Record<string, unknown>;
const REPO_HAS_LEGAL_FILES = LEGAL_FILES.some((file) => existsSync(join(REPO, file)));

describe('the npm package', () => {
  it("carries a LICENSE and NOTICE of its own, which npm reads only from the package's folder", () => {
    for (const file of LEGAL_FILES) {
      expect(readFileSync(join(PACKAGE, file), 'utf8'), file).not.toBe('');
    }
    expect(manifest.files).toEqual(expect.arrayContaining(LEGAL_FILES));
    expect(readFileSync(join(PACKAGE, 'LICENSE'), 'utf8')).toContain('Apache License\n                           Version 2.0');
    expect(manifest.license).toBe('Apache-2.0');
  });

  // Skipped where the repo's root has neither file: the package is also used from copies of this folder whose repository has no such files.
  it.skipIf(!REPO_HAS_LEGAL_FILES)("keeps its LICENSE and NOTICE the same as the repo's", () => {
    for (const file of LEGAL_FILES) {
      expect(readFileSync(join(PACKAGE, file), 'utf8'), file).toBe(readFileSync(join(REPO, file), 'utf8'));
    }
  });

  it('runs its one command, on Node 20 or later, with no dependencies to install', () => {
    expect(manifest.bin).toEqual({ 'dagboard-mcp': 'dist/server.mjs' });
    expect(manifest.engines).toEqual({ node: '>=20' });
    expect(manifest.dependencies).toBeUndefined();
    expect(manifest.private).toBeUndefined();
  });

  it('names the public repo it comes from, and where its issues go', () => {
    expect(manifest.repository).toEqual({ type: 'git', url: 'git+https://github.com/micro-quant/dagboard', directory: 'singleuser/mcp' });
    expect(manifest.bugs).toEqual({ url: 'https://github.com/micro-quant/dagboard/issues' });
    expect(manifest.homepage).toBe('https://github.com/micro-quant/dagboard/tree/HEAD/singleuser/mcp#readme');
  });
});
