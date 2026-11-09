// The Storage methods for the git hosts on their own: the tokens held, the repo's path each host
// takes, and the branch the workspace is kept in.

import { Code, type RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it, vi } from 'vitest';
import type { FolderDriver } from '../../../src/store/folder/index.ts';
import type { Repos } from '../../../src/store/repo/repos.ts';
import { holdRepoToken, useRepoBranch } from '../../../src/store/storage-service/repos.ts';

// Hosts where the user gave a token for `signedIn`, whose repos' default branch is main
function reposOf(signedIn: string[] = []) {
  const repos = {
    api: () => ({ defaultBranch: async () => 'main' }),
    signedIn: (host: string) => signedIn.includes(host),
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
