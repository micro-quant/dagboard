// The format's version and the manifest's header: finding the manifest, reading the header of any
// version, and refusing a newer one.

import { Code } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { checkReadable, FORMAT_VERSION, header, manifestOf } from '../../../src/bundles/format/version.ts';

const text = (value: string) => new TextEncoder().encode(value);

describe('manifestOf', () => {
  it('reads the manifest\'s JSON', () => {
    expect(manifestOf(new Map([['manifest.json', text('{"formatVersion": 1}')]]))).toEqual({ formatVersion: 1 });
  });

  it('refuses files without one, saying what a backup has, and one that isn\'t JSON', () => {
    expect(() => manifestOf(new Map())).toThrow(/no pyproject\.toml at its top/);
    expect(() => manifestOf(new Map([['manifest.json', text('{')]]))).toThrow(/^manifest\.json isn't JSON/);
  });
});

describe('header', () => {
  it('reads any version, with an edition and build that aren\'t strings as empty', () => {
    expect(header({ formatVersion: 7, edition: 'single-user', build: 'b' })).toEqual({ formatVersion: 7, edition: 'single-user', build: 'b' });
    expect(header({ formatVersion: 1, edition: 2 })).toEqual({ formatVersion: 1, edition: '', build: '' });
  });

  it('refuses a version that isn\'t a whole number from 1', () => {
    for (const formatVersion of [0, 1.5, '1', null, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => header({ formatVersion })).toThrow('manifest.json: formatVersion must be a whole number from 1');
    }
    expect(() => header([])).toThrow('manifest.json must be a JSON object');
  });
});

describe('checkReadable', () => {
  it('takes this version and older ones, and refuses a newer one', () => {
    expect(() => checkReadable(FORMAT_VERSION)).not.toThrow();
    expect(() => checkReadable(FORMAT_VERSION + 1)).toThrow(expect.objectContaining({
      code: Code.FAILED_PRECONDITION, message: `the bundle has format version ${FORMAT_VERSION + 1}, and this app reads up to ${FORMAT_VERSION}`,
    }));
  });
});
