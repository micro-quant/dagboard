// The files of an import in an AI client's frame: kept in the origin's IndexedDB, so the
// frame of a later call reads them, in place of the last import's, or in the frame's memory without
// IndexedDB; the model's text as UTF-8; and start_import, which the monoserver answers, or why it
// fails.
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { filesOfText, keptFiles, pickProblem, startImport } from '../src/mcp-app/import-files.ts';

const encoded = (text: string) => new TextEncoder().encode(text);

describe("an import's kept files", () => {
  it("are the last import's, for the frame of a later call", async () => {
    const indexedDB = new IDBFactory();
    await expect(keptFiles(indexedDB).get()).resolves.toBeUndefined();
    await keptFiles(indexedDB).put([{ name: 'a.py', data: encoded('x = 1') }]);
    await keptFiles(indexedDB).put([{ name: 'b.ipynb', data: encoded('{}') }, { name: 'c.csv', data: encoded('n\n1\n') }]);
    const files = await keptFiles(indexedDB).get();
    expect(files?.map(({ name }) => name)).toEqual(['b.ipynb', 'c.csv']);
    expect(new TextDecoder().decode(files![1]!.data)).toBe('n\n1\n');
  });

  it('are none where an earlier frame kept the files alone', async () => {
    const indexedDB = new IDBFactory();
    const opening = indexedDB.open('mcp-app.import', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('files');
    const db = await new Promise<IDBDatabase>((resolve) => (opening.onsuccess = () => resolve(opening.result)));
    await new Promise((resolve) => (db.transaction('files', 'readwrite').objectStore('files').put([{ name: 'a.xlsx', data: encoded('PK') }], 'last').onsuccess = resolve));
    db.close();
    await expect(keptFiles(indexedDB).get()).resolves.toBeUndefined();
  });

  it("live in the frame's memory without IndexedDB, or when it refuses them", async () => {
    const none = keptFiles(undefined);
    await none.put([{ name: 'a.py', data: encoded('x') }]);
    await expect(none.get()).resolves.toEqual([{ name: 'a.py', data: encoded('x') }]);

    const refusing = { open: () => { throw new Error('SecurityError'); } } as unknown as IDBFactory;
    const kept = keptFiles(refusing);
    await kept.put([{ name: 'a.py', data: encoded('x') }]);
    await expect(kept.get()).resolves.toEqual([{ name: 'a.py', data: encoded('x') }]);
  });
});

describe("start_import's files", () => {
  it("are the model's text, as UTF-8, or none for the user to pick", () => {
    expect(filesOfText({ files: null })).toBeUndefined();
    expect(filesOfText({})).toBeUndefined();
    expect(filesOfText({ files: [{ name: 'a.py', text: 'é = 1' }] })).toEqual([{ name: 'a.py', data: encoded('é = 1') }]);
    expect(() => filesOfText({ files: [{ name: 'a.py' }] })).toThrow('files must be null, for the user to pick them, or a list of {name, text}');
  });

  it("check the user's pick as an import's", () => {
    expect(pickProblem([new File(['{}'], 'a.ipynb'), new File([''], 'b.csv')])).toBeUndefined();
    expect(pickProblem([new File(['{}'], 'a.ipynb'), new File([''], 'a.ipynb')])).toBe('Two files are named a.ipynb.');
  });
});

describe('start_import', () => {
  const runner = (result: { output: string; isError: boolean }) => ({ run: vi.fn(async () => result) });

  it('has the monoserver start the files, then keeps them, and answers what it answered', async () => {
    const kept = keptFiles(undefined);
    const files = [{ name: 'sales.ipynb', data: encoded('{}') }, { name: 'sales.csv', data: encoded('n\n1\n') }];
    const started = { output: '{"files":[]}', isError: false };
    const operations = runner(started);
    await expect(startImport(files, { text: false }, operations, kept)).resolves.toBe(started);
    expect(operations.run).toHaveBeenCalledWith('start_import', { files: null }, { files });
    await expect(kept.get()).resolves.toBe(files);
  });

  it("fails for files that can't be an import's, or that the monoserver refuses, keeping the last import's", async () => {
    const kept = keptFiles(undefined);
    const refusing = runner({ output: 'start_import failed: two data files would have the same path: a/b_c.csv, a/b_c.csv', isError: true });
    await expect(startImport([{ name: 'book.xlsx', data: encoded('PK') }], { text: true }, refusing, kept)).resolves.toEqual({
      output: "start_import failed: book.xlsx isn't a notebook (.ipynb), a Python module (.py) or a CSV file (.csv), the files whose text can be passed. For a project's zip or a workbook, pass null, and the user picks it.",
      isError: true,
    });
    await expect(startImport([], { text: false }, refusing, kept)).resolves.toMatchObject({ isError: true });
    expect(refusing.run).not.toHaveBeenCalled();
    await expect(startImport([{ name: 'a.py', data: encoded('') }, { name: 'b c.csv', data: encoded('') }], { text: false }, refusing, kept)).resolves.toMatchObject({ isError: true });
    expect(refusing.run).toHaveBeenCalledTimes(1);
    await expect(kept.get()).resolves.toBeUndefined();
  });
});
