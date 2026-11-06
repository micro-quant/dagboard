// What the trust dialog shows of a source's update: each file's badge, diff and note, the note on
// what the update is, the outside widget packages it takes, and what the scan reads.
import type {
  BundleOrigin,
  BundleWidget,
  UpdatedFile,
} from '@microquant/api-core';
import { describe, expect, it } from 'vitest';

import {
  takenCode,
  takenFiles,
  takenWidgets,
  trustFile,
  updatedDagboards,
  updateNote,
} from './update-review.ts';

const file = (overrides: Partial<UpdatedFile> = {}): UpdatedFile => ({
  path: 'bricks/rates.py',
  kind: 'brick',
  id: '_private/rates',
  change: 'changed',
  kept: false,
  ...overrides,
});

const widget = (overrides: Partial<BundleWidget> = {}): BundleWidget => ({
  name: 'gauge',
  version: '1.0.0',
  sha256: '0'.repeat(64),
  license: 'MIT',
  repository: 'https://github.com/acme/gauge',
  kind: 'visualization',
  subType: 'gauge',
  exists: true,
  ...overrides,
});

const TRUSTED: BundleOrigin = {
  kind: 'git',
  repo: { host: 'github.com', path: 'acme/rates' },
  ref: 'main',
  commit: '0123456789abcdef0123456789abcdef01234567',
};
const NOW: BundleOrigin = {
  ...TRUSTED,
  commit: '89abcdef0123456789abcdef0123456789abcdef',
};

describe('trustFile', () => {
  it("shows a file's diff with its change as its badge", () => {
    expect(
      trustFile(
        file({ change: 'added', text: 'def handle(): ...', diff: '+def' })
      )
    ).toEqual({
      path: 'bricks/rates.py',
      kind: 'brick',
      id: '_private/rates',
      text: '+def',
      badge: 'new',
    });
    expect(trustFile(file({ text: 'def handle(): ...' })).text).toBe(
      'def handle(): ...'
    );
  });

  it('says the workspace keeps its own version of a file the user changed too', () => {
    const shown = trustFile(file({ kind: 'widget', kept: true, diff: '-a' }));
    expect(shown.kind).toBe('widget');
    expect(shown.badge).toBe('kept yours');
    expect(shown.note).toMatch(/keeps your version/);
  });

  it('says the workspace keeps a dagboard the source no longer has', () => {
    expect(
      trustFile(
        file({
          path: 'dagboards/rates.dgb',
          kind: 'dagboard',
          id: 'rates',
          change: 'removed',
          kept: true,
        })
      )
    ).toEqual({
      path: 'dagboards/rates.dgb',
      kind: 'dagboard',
      id: 'rates',
      badge: 'removed',
      missing:
        'The source no longer has this dagboard, so your workspace keeps it.',
    });
  });
});

describe('updateNote', () => {
  it("names the commit a repo was trusted at, and what it's at now", () => {
    expect(updateNote(TRUSTED, NOW, [file()])).toBe(
      'What changed in the repo github.com/acme/rates at main, commit 89abcde since commit 0123456, which you trusted.'
    );
  });

  it("says a folder changed since it was trusted, and that the user's changes stay", () => {
    const folder: BundleOrigin = { kind: 'folder', name: 'rates' };
    expect(updateNote(folder, folder, [file(), file({ kept: true })])).toBe(
      'What changed in the folder rates since you trusted it. Your workspace keeps your version of each file you changed too.'
    );
  });
});

describe('takenWidgets', () => {
  it('lists each package once, as the preview has it, with why the update refuses it', () => {
    const files = [
      file({ kind: 'widget', id: 'gauge', path: 'widgets/gauge/index.js' }),
      file({ kind: 'widget', id: 'gauge', path: 'widgets/gauge/style.css' }),
      file({ kind: 'widget', id: 'dial', refused: 'A built-in widget' }),
    ];
    expect(
      takenWidgets(files, [
        widget({ refused: 'From the preview' }),
        widget({ name: 'dial', subType: 'dial' }),
      ])
    ).toEqual([
      widget(),
      widget({ name: 'dial', subType: 'dial', refused: 'A built-in widget' }),
    ]);
  });

  it('leaves out the packages the workspace keeps, and those the preview lacks', () => {
    expect(
      takenWidgets(
        [
          file({ kind: 'widget', id: 'gauge', kept: true }),
          file({ kind: 'widget', id: 'dial' }),
        ],
        [widget()]
      )
    ).toEqual([]);
    expect(takenWidgets([file({ kind: 'widget', id: 'gauge' })])).toEqual([]);
  });
});

describe('what the scan reads', () => {
  it("takes the bricks and widgets' files the workspace doesn't keep nor refuses", () => {
    const brick = file();
    const script = file({ kind: 'widget', id: 'gauge', path: 'w/index.js' });
    expect(
      takenFiles([
        brick,
        script,
        file({ kept: true }),
        file({ kind: 'widget', refused: 'A built-in widget' }),
        file({ kind: 'dagboard', id: 'rates' }),
        file({ kind: 'data', id: 'rates.csv' }),
      ])
    ).toEqual([brick, script]);
  });

  it("reads the bricks' and the widgets' code with its text", () => {
    expect(
      takenCode([
        file({ text: 'def handle(): ...' }),
        file({ kind: 'widget', path: 'w/index.js', text: 'export {}' }),
        file({ kind: 'widget', path: 'w/README.md', text: '# gauge' }),
        file({ path: 'bricks/gone.py' }),
      ])
    ).toEqual([
      { path: 'bricks/rates.py', text: 'def handle(): ...' },
      { path: 'w/index.js', text: 'export {}' },
    ]);
  });

  it('describes the dagboards updated, as the preview does', () => {
    expect(
      updatedDagboards(
        {
          dagboards: [
            {
              id: 'rates',
              searchMetadata: {
                singleValue: { description: 'Rates by tenor' },
                multiValue: {},
              },
              snapshot: false,
              exists: true,
            },
            { id: 'fx', searchMetadata: null, snapshot: false, exists: true },
            {
              id: 'other',
              searchMetadata: null,
              snapshot: false,
              exists: true,
            },
          ],
        },
        ['rates', 'fx']
      )
    ).toEqual([
      { id: 'rates', description: 'Rates by tenor' },
      { id: 'fx', description: undefined },
    ]);
  });
});
