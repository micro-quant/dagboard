// The manifest as writing gives it, the settings it lists, and the search metadata read from it alone.

import { fromJson } from '@bufbuild/protobuf';
import { Code } from '@microquant/contracts/rpc';
import { AppearanceSchema, UserSettingsSchema } from '@microquant/contracts/shared/settings';
import { describe, expect, it } from 'vitest';
import { manifestFile, manifestSearchMetadata, settingsOf } from '../../../src/bundles/format/manifest.ts';
import { APPEARANCE, USER_SETTINGS } from '../../../src/bundles/format/paths.ts';
import { PYODIDE } from '../fixtures.ts';

const json = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder().decode(bytes));
const text = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

describe('manifestFile', () => {
  it('lists the entries in id order, the settings in type order, and leaves out settings without any', () => {
    const manifest = json(manifestFile({
      build: 'b', runtimes: [PYODIDE],
      dagboards: [{ id: 'b', searchMetadata: null, snapshot: true }, { id: 'a', searchMetadata: null, snapshot: false }],
      functions: ['_private/z', '_private/y'],
      settings: [{ type: USER_SETTINGS, id: 's' }, { type: APPEARANCE, id: 's' }],
    })) as Record<string, unknown>;
    expect(manifest.dagboards).toEqual([
      { id: 'a', file: 'dagboards/a.json', searchMetadata: null },
      { id: 'b', file: 'dagboards/b.json', searchMetadata: null, snapshot: 'snapshots/b.json' },
    ]);
    expect(manifest.functions).toEqual([{ id: '_private/y', file: 'functions/_private%2Fy.json' }, { id: '_private/z', file: 'functions/_private%2Fz.json' }]);
    expect(manifest.settings).toEqual([
      { type: APPEARANCE, id: 's', file: 'settings/appearance.json' }, { type: USER_SETTINGS, id: 's', file: 'settings/user.json' },
    ]);
    expect(manifest).toMatchObject({ formatVersion: 1, edition: 'single-user', build: 'b' });
    expect(json(manifestFile({ build: 'b', runtimes: [], dagboards: [], functions: [], settings: [] }))).not.toHaveProperty('settings');
  });

  it('refuses two runtimes with one id', () => {
    expect(() => manifestFile({ build: 'b', runtimes: [PYODIDE, PYODIDE], dagboards: [], functions: [], settings: [] }))
      .toThrow('the bundle has two runtimes "[\\"_root\\",\\"lib\\",\\"pyodide\\"]"');
  });
});

describe('settingsOf', () => {
  it('lists the settings a bundle holds in type order', () => {
    const user = { id: 'u', userSettings: fromJson(UserSettingsSchema, {}) };
    const appearance = { id: 'a', appearance: fromJson(AppearanceSchema, {}) };
    expect(settingsOf({ user, appearance })).toEqual([{ type: APPEARANCE, id: 'a' }, { type: USER_SETTINGS, id: 'u' }]);
    expect(settingsOf({})).toEqual([]);
  });
});

describe('manifestSearchMetadata', () => {
  it('gives each dagboard\'s metadata by id, leaving out the entries it can\'t read', () => {
    const metadata = manifestSearchMetadata(text({
      formatVersion: 1,
      dagboards: [{ id: 'a', searchMetadata: { singleValue: { icon: 'x' } } }, { id: 'b' }, { id: 1 }, { id: 'c', searchMetadata: { singleValue: [] } }],
    }));
    expect([...metadata]).toEqual([['a', { singleValue: { icon: 'x' }, multiValue: {} }], ['b', null]]);
  });

  it('refuses a newer format version', () => {
    expect(() => manifestSearchMetadata(text({ formatVersion: 2 }))).toThrow(expect.objectContaining({ code: Code.FAILED_PRECONDITION }));
  });
});
