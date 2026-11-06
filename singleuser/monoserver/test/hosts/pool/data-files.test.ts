// The data files a worker gets before a brick runs: those it lacks or has other bytes of, the
// removal of those the brick doesn't name, and the worker's files while a put is out and after.
import { describe, expect, it } from 'vitest';
import { changesFiles, dataFilesPut, markSending, markSent, putRequest } from '../../../src/hosts/pool/data-files.ts';
import type { BrickFile } from '../../../src/hosts/host.ts';

const file = (path: string, digest: string): BrickFile => ({ path, digest, bytes: new TextEncoder().encode(digest) });

describe('the data files a worker gets', () => {
  it('sends the files it lacks or has other bytes of, and removes those the brick doesn\'t name', () => {
    const have = new Map([['a.csv', 'd1'], ['b.csv', 'd2'], ['c.csv', 'd3']]);
    const put = dataFilesPut(have, [file('a.csv', 'd1'), file('b.csv', 'd9'), file('new.csv', 'd4')]);
    expect(put.lacking.map(({ path }) => path)).toEqual(['b.csv', 'new.csv']);
    expect(put.remove).toEqual(['c.csv']);
    expect(changesFiles(put)).toBe(true);
    expect(putRequest(put)).toEqual({ files: [{ path: 'b.csv', data: put.lacking[0].bytes }, { path: 'new.csv', data: put.lacking[1].bytes }], remove: ['c.csv'] });
  });

  it('sends nothing to a worker that has the brick\'s files and no others', () => {
    const put = dataFilesPut(new Map([['a.csv', 'd1']]), [file('a.csv', 'd1')]);
    expect(changesFiles(put)).toBe(false);
  });

  it('keeps the files a put sends or removes as ones the worker may have until it answers', () => {
    const have = new Map([['a.csv', 'd1'], ['old.csv', 'd2']]);
    const put = dataFilesPut(have, [file('a.csv', 'd5')]);
    markSending(have, put);
    expect([...have]).toEqual([['a.csv', ''], ['old.csv', '']]);
    // A put that failed leaves them to send and remove again
    expect(dataFilesPut(have, [file('a.csv', 'd5')]).remove).toEqual(['old.csv']);
    markSent(have, put);
    expect([...have]).toEqual([['a.csv', 'd5']]);
  });
});
