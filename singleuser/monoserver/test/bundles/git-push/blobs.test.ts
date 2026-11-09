// A file's bytes as git sees them: the SHA-1 of its blob, and whether it goes up as text.

import { describe, expect, it } from 'vitest';
import { blobSha, textOf } from '../../../src/bundles/git-push/blobs.ts';

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('blobSha', () => {
  it('names the bytes as git hash-object does', async () => {
    expect(await blobSha(new Uint8Array())).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
    expect(await blobSha(encode('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
  });
});

describe('textOf', () => {
  it('reads UTF-8 as text, keeping a byte order mark', () => {
    expect(textOf(encode('héllo\n'))).toBe('héllo\n');
    expect(textOf(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toBe('﻿a');
    expect(textOf(new Uint8Array())).toBe('');
  });

  it('takes bytes with a NUL, or that are not UTF-8, as binary', () => {
    expect(textOf(new Uint8Array([0x61, 0x00, 0x62]))).toBeUndefined();
    expect(textOf(new Uint8Array([0xff, 0xfe]))).toBeUndefined();
  });
});
