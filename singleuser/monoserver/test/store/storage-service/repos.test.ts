// The Storage methods for the git hosts on their own: the tokens held, the repo's path each host
// takes, and the branch the workspace is kept in.

import { Code, type RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it, vi } from 'vitest';
import type { FolderDriver } from '../../../src/store/folder/index.ts';
import type { Repos } from '../../../src/store/repo/repos.ts';
import { holdRepoToken, useRepoBranch } from '../../../src/store/storage-service/repos.ts';

// Hosts where the user gave a token for `signedIn`, or repos, `<host>/<path>`, with one of their own,
// whose repos' default branch is main
function reposOf(signedIn: string[] = []) {
  const repos = {
    api: () => ({ defaultBranch: async () => 'main' }),
    signedIn: (host: string, path?: string) => signedIn.includes(host) || (path !== undefined && signedIn.includes(`${host}/${path}`)),
    name: vi.fn(),
    setToken: vi.fn(),
    setSourceToken: vi.fn(),
  };
  return { repos, as: repos as unknown as Repos };
}

const refusal = (promise: Promise<unknown>) => promise.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);

describe('the git hosts', () => {
  it("holds the host's token, or a source's own for its repo", () => {
    const { repos, as } = reposOf();
    holdRepoToken(as, { host: 'github.com', token: 't' });
    holdRepoToken(as, { host: 'gitlab.com', path: 'group/sub/name', token: 's' });
    expect(repos.setToken).toHaveBeenCalledWith('github.com', 't');
    expect(repos.setSourceToken).toHaveBeenCalledWith(expect.objectContaining({ host: 'gitlab.com' }), 's');
    expect(() => holdRepoToken(as, { host: 'example.com' } as never)).toThrow('The app knows no git host "example.com"');
    expect(() => holdRepoToken(as, { host: 'github.com', token: '' })).toThrow('RepoToken takes the token, or none');
  });

  it("holds a repo's own token on a git server by the path of its URL, and refuses a path that isn't one", () => {
    const { repos, as } = reposOf();
    holdRepoToken(as, { host: 'http://localhost:3000', path: 'ada/Rates.git', token: 'own' });
    expect(repos.setSourceToken).toHaveBeenLastCalledWith({ host: 'http://localhost:3000', path: 'ada/Rates.git' }, 'own');
    holdRepoToken(as, { host: 'http://localhost:3000', path: 'ada/Rates.git' });
    expect(repos.setSourceToken).toHaveBeenLastCalledWith({ host: 'http://localhost:3000', path: 'ada/Rates.git' }, undefined);
    for (const path of ['ada/../rates.git', 'ada rates', '']) {
      expect(() => holdRepoToken(as, { host: 'http://localhost:3000', path, token: 'own' }), path).toThrow("RepoToken takes a repo's path");
    }
    expect(repos.setSourceToken).toHaveBeenCalledTimes(2);
  });

  it('keeps the workspace in a repo whose own token the window gave, with none for the host', async () => {
    const { as } = reposOf(['gitlab.com/team/dagboards']);
    const useRepo = vi.fn(async () => {});
    await useRepoBranch({ useRepo } as unknown as FolderDriver, as, { host: 'gitlab.com', path: 'team/dagboards' });
    expect(useRepo).toHaveBeenLastCalledWith({ host: 'gitlab.com', path: 'team/dagboards', branch: 'main' });
  });

  it("keeps the workspace in the request's branch, or the default one", async () => {
    const { as } = reposOf(['github.com']);
    const useRepo = vi.fn(async () => {});
    const folder = { useRepo } as unknown as FolderDriver;

    await useRepoBranch(folder, as, { host: 'github.com', path: '/ada/dagboards.git/' });
    expect(useRepo).toHaveBeenLastCalledWith({ host: 'github.com', path: 'ada/dagboards', branch: 'main' });
    await useRepoBranch(folder, as, { host: 'github.com', path: 'ada/dagboards', branch: ' work ' });
    expect(useRepo).toHaveBeenLastCalledWith({ host: 'github.com', path: 'ada/dagboards', branch: 'work' });
  });

  it('refuses a path the host takes no repo by, an empty branch, and a host without a token', async () => {
    const { as } = reposOf(['github.com']);
    const useRepo = vi.fn(async () => {});
    const folder = { useRepo } as unknown as FolderDriver;

    expect(await refusal(useRepoBranch(folder, as, { host: 'github.com', path: 'ada/sub/dagboards' }))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: 'UseRepo takes the repo as <owner>/<name>',
    });
    expect(await refusal(useRepoBranch(folder, as, { host: 'github.com', path: 'ada/dagboards', branch: ' ' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await refusal(useRepoBranch(folder, as, { host: 'gitlab.com', path: 'group/name' }))).toMatchObject({
      code: Code.PERMISSION_DENIED, message: 'Give your gitlab.com token to keep the workspace in a repo there',
    });
    expect(useRepo).not.toHaveBeenCalled();
  });
});
