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
  it('has actions for the sources the user added, and none for the browser or a default source', () => {
    expect(isAdded(source())).toBe(true);
    expect(isAdded(source({ kind: 'folder' }))).toBe(true);
    expect(isAdded(source({ kind: 'cloud' }))).toBe(true);
    expect(isAdded(source({ kind: 'browser' }))).toBe(false);
    expect(isAdded(source({ kind: 'default' }))).toBe(false);
  });

  it("shows a commit's short form, a default source's ref as it is, and no version where it has none", () => {
    expect(
      versionAt(source({ status: { writable: false, version: COMMIT } }))
    ).toBe('commit 0123456');
    expect(
      versionAt(
        source({
          kind: 'default',
          status: { writable: false, version: 'v1.2.0' },
        })
      )
    ).toBe('v1.2.0');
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
