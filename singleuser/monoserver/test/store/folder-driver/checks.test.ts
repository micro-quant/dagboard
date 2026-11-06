// A folder's checks before the driver keeps the workspace in it, or its git history, on folders
// in memory: what each refuses, with which code, and that none writes to the folder.

import { Code } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { checkChosen, checkHistory } from '../../../src/store/folder/driver/checks.ts';
import { MemoryFolder } from '../memory-folder.ts';

describe('checkChosen', () => {
  it('lets an empty folder, or one with only a README, through, writing nothing', async () => {
    const empty = new MemoryFolder();
    await checkChosen(empty);
    const readme = new MemoryFolder();
    readme.put('README.md', '# Work\n');
    await checkChosen(readme);
    expect([...empty.take(), ...readme.take()]).toEqual([]);
  });

  it('refuses a folder the app may not write', async () => {
    const folder = new MemoryFolder();
    folder.permission = 'prompt';
    await expect(checkChosen(folder)).rejects.toMatchObject({ code: Code.PERMISSION_DENIED });
  });

  it('refuses a folder that isn\'t there anymore', async () => {
    const folder = new MemoryFolder();
    folder.detach();
    await expect(checkChosen(folder)).rejects.toMatchObject({ code: Code.NOT_FOUND });
  });

  it('refuses a folder with other files and no workspace, writing nothing', async () => {
    const folder = new MemoryFolder();
    folder.put('notes.txt', 'mine');
    await expect(checkChosen(folder)).rejects.toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(folder.take()).toEqual([]);
  });
});

describe('checkHistory', () => {
  it('lets a folder with no `.git` through', async () => {
    const folder = new MemoryFolder();
    await checkHistory(folder);
    expect(folder.take()).toEqual([]);
  });

  it('refuses a folder the app may not read', async () => {
    const folder = new MemoryFolder();
    folder.permission = 'denied';
    await expect(checkHistory(folder)).rejects.toMatchObject({ code: Code.PERMISSION_DENIED });
  });

  it('refuses a folder with a `.git` of the user\'s own', async () => {
    const folder = new MemoryFolder();
    folder.put('.git', 'gitdir: ../elsewhere\n');
    await expect(checkHistory(folder)).rejects.toMatchObject({ code: Code.FAILED_PRECONDITION });
  });
});
