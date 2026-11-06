// GitHub's API URLs, and what its refusals of a push tell the user.

import { describe, expect, it } from 'vitest';
import { githubCantWrite, githubRefusedRef, githubRepoApi } from '../../../src/bundles/git-hosts/github.ts';
import { Host } from '../../../src/bundles/git-hosts/host.ts';
import { HOST_ROOTS } from '../../../src/bundles/git-hosts/roots.ts';

const json = (body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status: 403, headers });
const noFetch = () => Promise.reject(new Error('no request'));

describe('githubRepoApi', () => {
  it('is the repo\'s URL under the API\'s root', () => {
    expect(githubRepoApi(new Host({ host: 'github.com', path: 'ada/lib' }, noFetch), HOST_ROOTS)).toBe('https://api.github.com/repos/ada/lib');
  });
});

describe('githubCantWrite', () => {
  it('names the app\'s installation, a classic token\'s scopes, or a fine-grained token\'s settings', async () => {
    expect(await githubCantWrite('ada/lib', json({ message: 'Resource not accessible by integration' })))
      .toMatch(/^dagboard\.ai's GitHub app can't write to github\.com\/ada\/lib/);
    expect(await githubCantWrite('ada/lib', json({ message: 'x' }, { 'X-OAuth-Scopes': 'gist, repo' })))
      .toMatch(/^Your token has the repo scope, but your GitHub account can't write to github\.com\/ada\/lib: ask ada/);
    expect(await githubCantWrite('ada/lib', json({ message: 'x' }, { 'X-OAuth-Scopes': 'public_repo' }))).toMatch(/^Your classic token can't write/);
    expect(await githubCantWrite('ada/lib', json({ message: 'Resource not accessible by personal access token' }, { 'X-OAuth-Scopes': 'repo' })))
      .toMatch(/^Your token can't write to github\.com\/ada\/lib\. Edit it on GitHub/);
    expect(await githubCantWrite('ada/lib')).toMatch(/Its Resource owner must be ada,/);
    expect(await githubCantWrite('ada/lib', new Response('not json', { status: 403 }))).toMatch(/^Your token can't write/);
  });
});

describe('githubRefusedRef', () => {
  it('quotes GitHub\'s message on one line, without its last full stop', async () => {
    expect(await githubRefusedRef('ada/lib', 'main', json({ message: '  Repository rule\n violations   found.\n' })))
      .toBe('GitHub refused to move the branch main of github.com/ada/lib ("Repository rule violations found"): a branch protection rule or a ruleset may protect it. Push to another branch, or ask the repo\'s admins to let you push to this one.');
    expect(await githubRefusedRef('ada/lib', 'main', new Response('', { status: 422 })))
      .toMatch(/^GitHub refused to move the branch main of github\.com\/ada\/lib: a branch protection rule/);
  });
});
