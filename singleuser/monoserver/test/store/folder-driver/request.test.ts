// What a sync asked for by the window says of the review: the requests refused, and what the
// sync agrees to.

import { Code } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { agreedTo, bothRefused, keepRefused } from '../../../src/store/folder/driver/request.ts';

const change = { kind: 'brick' as const, name: 'ols', path: 'bricks/ols.py' };
const review = { deleted: [change], replaced: [] };
const first = { deleted: [], replaced: [], first: { toFolder: [change], toBrowser: [] } };
const another = { deleted: [], replaced: [], first: { toFolder: [change], toBrowser: [change], another: true as const } };

describe('bothRefused', () => {
  it('refuses a request that both confirms and keeps', () => {
    expect(bothRefused({ confirm: true, keep: true })?.code).toBe(Code.INVALID_ARGUMENT);
    expect(bothRefused({ confirm: true })).toBeUndefined();
    expect(bothRefused({ keep: true })).toBeUndefined();
    expect(bothRefused({})).toBeUndefined();
  });
});

describe('keepRefused', () => {
  it('refuses to keep the working copy\'s side of a first sync that keeps it all already', () => {
    const refused = keepRefused({ keep: true }, first, 'Work');
    expect(refused?.code).toBe(Code.FAILED_PRECONDITION);
    expect(refused?.message).toContain('The first sync with Work');
  });

  it('lets a first sync with another workspace, a later review, or no keep through', () => {
    expect(keepRefused({ keep: true }, another, 'Work')).toBeUndefined();
    expect(keepRefused({ keep: true }, review, 'Work')).toBeUndefined();
    expect(keepRefused({ keep: true }, undefined, 'Work')).toBeUndefined();
    expect(keepRefused({ confirm: true }, first, 'Work')).toBeUndefined();
  });
});

describe('agreedTo', () => {
  it('confirms or keeps the review the last sync stopped at, or neither', () => {
    expect(agreedTo({ confirm: true }, review)).toEqual({ confirmed: review });
    expect(agreedTo({ keep: true }, review)).toEqual({ keep: review });
    expect(agreedTo({}, review)).toEqual({});
  });

  it('agrees to nothing where the last sync stopped for nothing', () => {
    expect(agreedTo({ confirm: true }, undefined)).toBeUndefined();
  });
});
