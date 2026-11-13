// The SHA-1 git names a file's bytes by, as a blob, and whether a folder's file is a committed
// blob, as it is or with the CRLF line endings git's autocrlf checks a file out with on Windows.

import { describe, expect, it } from 'vitest';
import { blobSha } from '../../../src/bundles/git-push/blobs.ts';
import { isBlob } from '../../../src/store/folder/git/blobs.ts';

const bytes = (text: string) => new TextEncoder().encode(text);

describe("the folder's git blobs", () => {
  it('names bytes as git hash-object does', async () => {
    expect(await blobSha(new Uint8Array())).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
    expect(await blobSha(bytes('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
  });

  it("matches a blob as it is, or with each line's CRLF as LF", async () => {
    const lf = await blobSha(bytes('a\nb\n'));
    expect(await isBlob(bytes('a\nb\n'), lf)).toBe(true);
    expect(await isBlob(bytes('a\r\nb\r\n'), lf)).toBe(true);
    // A lone CR isn't a line ending, and other bytes don't match
    expect(await isBlob(bytes('a\rb\r'), lf)).toBe(false);
    expect(await isBlob(bytes('a\nc\n'), lf)).toBe(false);
  });

  it('matches a blob committed with CRLF only as it is', async () => {
    const crlf = await blobSha(bytes('a\r\nb\r\n'));
    expect(await isBlob(bytes('a\r\nb\r\n'), crlf)).toBe(true);
    expect(await isBlob(bytes('a\nb\n'), crlf)).toBe(false);
  });
});
