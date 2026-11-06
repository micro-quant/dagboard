// GitLab's API URLs, what its project says of being empty and its default branch, and what its
// refusal of a push to a protected branch tells the user.

import { Code } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { gitlabDefaultBranch, gitlabProjectApi, gitlabProjectEmpty, gitlabProtected } from '../../../src/bundles/git-hosts/gitlab.ts';
import { Host } from '../../../src/bundles/git-hosts/host.ts';
import { HOST_ROOTS } from '../../../src/bundles/git-hosts/roots.ts';

const noFetch = () => Promise.reject(new Error('no request'));
const host = new Host({ host: 'gitlab.com', path: 'grp/sub/lib' }, noFetch);

describe('gitlabProjectApi', () => {
  it('is the project\'s path, percent-encoded as one part, under the API\'s root', () => {
    expect(gitlabProjectApi(host, HOST_ROOTS)).toBe('https://gitlab.com/api/v4/projects/grp%2Fsub%2Flib');
  });
});

describe('gitlabProjectEmpty', () => {
  it('is as empty_repo says, else as the default branch is missing', () => {
    expect(gitlabProjectEmpty({ empty_repo: true, default_branch: 'main' })).toBe(true);
    expect(gitlabProjectEmpty({ empty_repo: false, default_branch: null })).toBe(false);
    expect(gitlabProjectEmpty({ default_branch: null })).toBe(true);
    expect(gitlabProjectEmpty({ default_branch: 'main' })).toBe(false);
  });
});

describe('gitlabDefaultBranch', () => {
  it('is the project\'s default branch, refusing an empty project as empty and one with no branch as missing', () => {
    expect(gitlabDefaultBranch(host, { default_branch: 'main' })).toBe('main');
    expect(() => gitlabDefaultBranch(host, { default_branch: null })).toThrow(expect.objectContaining({ code: Code.FAILED_PRECONDITION }));
    expect(() => gitlabDefaultBranch(host, { empty_repo: false, default_branch: '' })).toThrow(expect.objectContaining({ code: Code.NOT_FOUND }));
  });
});

describe('gitlabProtected', () => {
  it('says why a protected branch refused the push, and nothing for any other refusal, leaving the body readable', async () => {
    const response = new Response(JSON.stringify({ message: 'You are not allowed to push into this branch' }), { status: 403 });
    expect(await gitlabProtected('grp/lib', response)).toMatch(/^The branch is protected in gitlab\.com\/grp\/lib/);
    expect(await response.json()).toEqual({ message: 'You are not allowed to push into this branch' });
    expect(await gitlabProtected('grp/lib', new Response(JSON.stringify({ message: { base: ['You are not allowed to push into this branch'] } })))).toMatch(/^The branch/);
    expect(await gitlabProtected('grp/lib', new Response(JSON.stringify({ message: '403 Forbidden' })))).toBeUndefined();
    expect(await gitlabProtected('grp/lib', new Response('not json'))).toBeUndefined();
    expect(await gitlabProtected('grp/lib')).toBeUndefined();
  });
});
