// A repo's URL that a conversion takes, or why it doesn't, as the user reads it, and what the
// review says the conversion read of the repo.
import { describe, expect, it } from 'vitest';

import { isRepoUrl, problemOfRepo, repoLabel, sourceLine, sourceUrl } from './repo.ts';

describe("a repo's URL", () => {
  it("is taken for a GitHub repo, or a folder of one at a branch", () => {
    expect(problemOfRepo('https://github.com/ada/sales')).toBeUndefined();
    expect(isRepoUrl(' https://github.com/ada/sales/tree/main/report ')).toBe(true);
    expect(isRepoUrl('   ')).toBe(false);
  });

  it("is refused when it isn't a repo's, or is another host's", () => {
    expect(problemOfRepo(' sales.ipynb ')).toBe(
      "sales.ipynb isn't a GitHub repo's URL, such as https://github.com/<owner>/<repo>, or a folder's, …/tree/<branch>/<folder>."
    );
    expect(isRepoUrl('https://github.com/ada/sales/blob/main/report.py')).toBe(false);
    expect(problemOfRepo('https://gitlab.com/ada/sales')).toBe('Only repos on GitHub convert, not gitlab.com/ada/sales.');
  });

  it('reads as its host, path and tree', () => {
    expect(repoLabel('https://github.com/ada/sales/tree/main/report')).toBe('github.com/ada/sales/tree/main/report');
    expect(repoLabel('https://github.com/ada/sales')).toBe('github.com/ada/sales');
    expect(repoLabel(' not a URL ')).toBe('not a URL');
  });
});

describe('what the review says was read', () => {
  const commit = '0123456789abcdef0123456789abcdef01234567';

  it('names the ref, unless it is the commit, and the folder, if one was read', () => {
    expect(sourceLine({ repo: 'github.com/ada/sales', ref: 'main', commit })).toBe('Converted from github.com/ada/sales at main, commit 0123456.');
    expect(sourceLine({ repo: 'github.com/ada/sales', ref: commit, commit, folder: 'report' })).toBe(
      'Converted from the folder report of github.com/ada/sales at commit 0123456.'
    );
  });

  it("links the tree at the commit, with the folder's parts encoded", () => {
    expect(sourceUrl({ repo: 'github.com/ada/sales', ref: 'main', commit, folder: 'weekly report/q1' })).toBe(
      `https://github.com/ada/sales/tree/${commit}/weekly%20report/q1`
    );
    expect(sourceUrl({ repo: 'github.com/ada/sales', ref: 'main', commit })).toBe(`https://github.com/ada/sales/tree/${commit}`);
  });
});
