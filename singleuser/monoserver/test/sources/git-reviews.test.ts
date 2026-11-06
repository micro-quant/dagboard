// What a newer commit changes for a source with saves not pushed yet: the files only the newer
// commit changes, and those the user's saves change too, marked as the user's, with their change from
// the user's version, or left out where the user's is the newer commit's already.

import { describe, expect, it } from 'vitest';
import { keptChanges } from '../../src/sources/git-reviews.ts';

const files = (entries: Record<string, string>) => new Map(Object.entries(entries).map(([path, text]) => [path, new TextEncoder().encode(text)]));

describe('keptChanges', () => {
  it('keeps the newer commit\'s changes to files the saves leave alone', () => {
    const before = files({ 'rates/fx.py': 'a\n', 'rates/io.py': 'x\n' });
    const changed = keptChanges(before, files({ 'rates/fx.py': 'b\n', 'rates/io.py': 'x\n' }), before);
    expect(changed.map(({ path, change, kept }) => ({ path, change, kept }))).toEqual([{ path: 'rates/fx.py', change: 'changed', kept: undefined }]);
  });

  it('marks a file the saves change too as kept, with its change from the user\'s version', () => {
    const changed = keptChanges(files({ 'rates/fx.py': 'a\n' }), files({ 'rates/fx.py': 'b\n' }), files({ 'rates/fx.py': 'c\n' }));
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ path: 'rates/fx.py', change: 'changed', kept: true, text: 'b\n' });
    expect(changed[0]!.diff).toContain('-c');
  });

  it('leaves out a file the saves changed to the newer commit\'s version already', () => {
    expect(keptChanges(files({ 'rates/fx.py': 'a\n' }), files({ 'rates/fx.py': 'b\n' }), files({ 'rates/fx.py': 'b\n' }))).toEqual([]);
  });
});
