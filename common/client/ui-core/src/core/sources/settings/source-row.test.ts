// What a source's row in Settings' Sources says: its version, why it needs the user, what its
// access icon says, and what a built-in library holds.
import type { Source } from '@microquant/contracts/sources';
import { describe, expect, it } from 'vitest';

import {
  accessLabel,
  attentionText,
  builtInLine,
  isAdded,
  lapsedText,
  tokenText,
  versionAt,
} from './source-row.ts';

const COMMIT = '0123456789abcdef0123456789abcdef01234567';

const source = (overrides: Partial<Source> = {}): Source => ({
  namespace: 'github.com/acme/rates',
  kind: 'git',
  title: 'rates',
  access: 'read-only',
  library: 'rates',
  published: true,
  status: { writable: false },
  ...overrides,
});

describe("a source's row", () => {
  it('has actions for the sources the user added and the default sources, and none for the browser', () => {
    expect(isAdded(source())).toBe(true);
    expect(isAdded(source({ kind: 'folder' }))).toBe(true);
    expect(isAdded(source({ kind: 'cloud' }))).toBe(true);
    expect(isAdded(source({ kind: 'git', default: true }))).toBe(true);
    expect(isAdded(source({ kind: 'browser' }))).toBe(false);
  });

  it("shows a commit's short form, and no version where it has none", () => {
    expect(
      versionAt(source({ status: { writable: false, version: COMMIT } }))
    ).toBe('commit 0123456');
    expect(
      versionAt(source({ status: { writable: false, version: 'v1.2.0' } }))
    ).toBeUndefined();
    expect(versionAt(source())).toBeUndefined();
  });

  it("says why it needs the user: the last change's failure, then the read's error, then the lapsed access", () => {
    const failing = source({ status: { writable: false, error: 'Not found' } });
    expect(attentionText(failing, 'Blocked', true)).toBe('Blocked');
    expect(attentionText(failing, undefined, true)).toBe('Not found');
    expect(attentionText(source(), undefined, true)).toBe(lapsedText());
    expect(attentionText(source(), undefined, false)).toBeUndefined();
  });
});

describe("a git source's ask for its host's token", () => {
  it('says what to give: a token to push or to read, a new one for a token refused, and another for one that may not see the repo', () => {
    expect(tokenText({ host: 'github.com', to: 'push' })).toBe('Give your GitHub token to push the saves made here.');
    expect(tokenText({ host: 'github.com', to: 'read' })).toBe('Give your GitHub token to read this private repo.');
    expect(tokenText({ host: 'github.com', to: 'read', refused: true })).toBe(
      'GitHub refused your token: it may be wrong or expired. Paste a new one, then choose Replace token.'
    );
    expect(tokenText({ host: 'github.com', to: 'read', unseen: true })).toBe(
      "Your GitHub token may not see this repo yet: a token for an organization may wait on the organization's approval, or the token may have no access to this repo. Paste a new one, then choose Replace token, or choose Remove token."
    );
  });

  it("says a token of the source's own that the host refused or showed no such repo is its own, with Forget token to use the host's", () => {
    expect(tokenText({ host: 'github.com', to: 'read', refused: true }, true)).toBe(
      "GitHub refused this source's own token: it may be wrong or expired. Paste a new one, then choose Replace token."
    );
    expect(tokenText({ host: 'gitlab.com', to: 'read', unseen: true }, true)).toBe(
      "This source's own token may not see its repo yet: a token for an organization may wait on the organization's approval, or the token may have no access to this repo. Paste a new one, then choose Replace token, or choose Forget token to use your GitLab token."
    );
    // An ask for a token that isn't there is the host's, as before
    expect(tokenText({ host: 'github.com', to: 'read' }, true)).toBe('Give your GitHub token to read this private repo.');
  });

  it("says the read's error on the row's line before the token it asks for", () => {
    const unseen = source({
      status: { writable: false, error: 'Not found', askToken: { host: 'github.com', to: 'read', unseen: true } },
    });
    expect(attentionText(unseen, undefined, false)).toBe('Not found');
  });
});

describe("a source's access icon", () => {
  it('says what the app may do there, and the branch a git source pushes to', () => {
    expect(accessLabel('read-only', true, 'main')).toBe(
      'Read-only: save a copy of a dagboard to change it.'
    );
    expect(accessLabel('read-write', true, 'main')).toBe(
      'Read-write, once you allow writing again.'
    );
    expect(accessLabel('read-write', false, 'main')).toBe(
      'Read-write: saves are committed and pushed to main.'
    );
    expect(accessLabel('read-write', false, undefined)).toBe(
      'Read-write: changes are saved there.'
    );
  });
});

describe("a built-in library's line", () => {
  it('says what the libraries the app knows hold, and nothing for another', () => {
    expect(builtInLine('brickutils')).toBe('The core Logic Bricks.');
    expect(builtInLine('examples')).toBe(
      'Example Logic Bricks, and the sample dagboards.'
    );
    expect(builtInLine('rexamples')).toBe(
      'Example Logic Bricks in R, for the R samples.'
    );
    expect(builtInLine('rates')).toBeUndefined();
  });
});
