// The data files of a project's zip that an import puts in the workspace's data files: the
// files its overview names a dataFile, each found in the zip by its path as project.py reads it.

import { Zip, ZipPassThrough, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { ImportFiles } from '../../src/code-import/import-files.ts';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
// An overview of the files, each with its dataFile or null
const overview = (files: [path: string, dataFile: string | null][]): string => JSON.stringify({ files: files.map(([path, dataFile]) => ({ path, dataFile })) });

// A zip of the entries, in order, names that repeat among them, as zipfile's append mode writes them
function zipOf(entries: [name: string, text: string][]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const zip = new Zip((err, chunk) => {
    if (err) {
      throw err;
    }
    chunks.push(chunk);
  });
  for (const [name, text] of entries) {
    const file = new ZipPassThrough(name);
    zip.add(file);
    file.push(bytes(text), true);
  }
  zip.end();
  const out = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.length, 0));
  chunks.reduce((at, chunk) => (out.set(chunk, at), at + chunk.length), 0);
  return out;
}

describe("a project's data files", () => {
  it('are the files its overview names a dataFile, each at that path, unpacked from the zip as project.py reads it', () => {
    const zip = zipSync({ 'p\\data\\a.csv': bytes('a'), './p/b.csv': bytes('first'), 'p/b.csv': bytes('second'), 'p/c.csv': bytes('c'), 'p/run.py': bytes('') });
    const files = new ImportFiles([{ name: 'p.zip', data: zip }], undefined, new AbortController().signal);
    // A path with `\` or `.` is the file's, and of two files at one path, the first is the project's
    expect(files.projectData('p.zip', overview([['p/b.csv', 'p/b.csv'], ['p/c.csv', null], ['p/data/a.csv', 'p/data/a.csv'], ['p/run.py', null]])))
      .toEqual([{ path: 'p/data/a.csv', bytes: bytes('a') }, { path: 'p/b.csv', bytes: bytes('first') }]);
    expect(files.projectData('p.zip', overview([['p/run.py', null]]))).toEqual([]);
  });

  it('take the first of two entries with the same name, as project.py does', () => {
    const zip = zipOf([['p/data.csv', 'first'], ['p/run.py', ''], ['p/data.csv', 'second']]);
    const files = new ImportFiles([{ name: 'p.zip', data: zip }], undefined, new AbortController().signal);
    expect(files.projectData('p.zip', overview([['p/data.csv', 'p/data.csv'], ['p/run.py', null]]))).toEqual([{ path: 'p/data.csv', bytes: bytes('first') }]);
  });
});
