// What a git source's files say of its workspace: the library's package that its bricks' hosts
// import, and the refusal of a repo that isn't a dagboard workspace, by its name.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { pyprojectText } from '../../src/bundles/repo.ts';
import { packageFiles, workspaceRead } from '../../src/sources/git-workspace.ts';
import { notAWorkspace } from '../../src/sources/workspace-files.ts';

const encode = (text: string) => new TextEncoder().encode(text);

describe('packageFiles', () => {
  it('is the pyproject.toml and the Python files of the library\'s package', () => {
    const files = new Map([
      ['pyproject.toml', encode(pyprojectText('rates'))], ['rates/fx.py', encode('')], ['rates/util/io.py', encode('')], ['rates/data.csv', encode('')],
      ['other/x.py', encode('')], ['dagboards/a.dgb', encode('')],
    ]);
    expect(packageFiles(files).map(({ path }) => path)).toEqual(['pyproject.toml', 'rates/fx.py', 'rates/util/io.py']);
  });

  it('is nothing without a pyproject.toml', () => {
    expect(packageFiles(new Map([['rates/fx.py', encode('')]]))).toEqual([]);
  });
});

describe('workspaceRead', () => {
  it('answers what the read does', async () => {
    expect(await workspaceRead('github.com/acme/rates', async () => 'read')).toBe('read');
  });

  it('refuses a repo that isn\'t a workspace by its name, and rejects as the read does otherwise', async () => {
    await expect(workspaceRead('github.com/acme/rates', async () => {
      throw notAWorkspace('repo', 'acme/rates');
    })).rejects.toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringContaining('github.com/acme/rates has no pyproject.toml') });
    await expect(workspaceRead('github.com/acme/rates', async () => {
      throw new RpcError(Code.UNAVAILABLE, 'host down');
    })).rejects.toMatchObject({ code: Code.UNAVAILABLE });
  });
});
