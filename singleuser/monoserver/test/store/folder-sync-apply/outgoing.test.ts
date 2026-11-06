// What a folder's sync writes to the folder and removes from it: the paths it writes, the files
// it finds in place, the files a removal or a widget's new files leave behind, and the order it
// removes folders in.

import { describe, expect, it } from 'vitest';
import { findFile, type FolderFile } from '../../../src/store/folder/handles.ts';
import { deepestFirst, inPlace, misplaced, removedFiles, widgetFilesGone, writesToFolder } from '../../../src/store/folder/sync/apply/outgoing.ts';
import type { Outcome, Remote } from '../../../src/store/folder/sync/state.ts';
import { MemoryFolder } from '../memory-folder.ts';

async function files(...paths: string[]): Promise<FolderFile[]> {
  const folder = new MemoryFolder();
  paths.forEach((path) => folder.put(path, path));
  return Promise.all(paths.map(async (path) => (await findFile(folder, path))!));
}

async function remote(path: string, fields: Partial<Remote> = {}): Promise<Remote> {
  const [file] = await files(path);
  return { file: file!, blob: await file!.handle.getFile(), hash: 'h', ...fields };
}

describe('misplaced', () => {
  it('finds a file away from its place, a stale one, and one kept twice', async () => {
    const snapshot = await remote('.dagboard/snapshots/A.json');
    expect(misplaced(snapshot, () => '.dagboard/snapshots/A.json')).toBe(false);
    expect(misplaced(snapshot, () => 'dagboards/A.results.json')).toBe(true);
    expect(misplaced({ ...snapshot, stale: true }, () => '.dagboard/snapshots/A.json')).toBe(true);
    expect(misplaced({ ...snapshot, other: snapshot.file }, () => '.dagboard/snapshots/A.json')).toBe(true);
    expect(misplaced(undefined, () => 'x')).toBe(false);
  });

  it('leaves a widget\'s folder where it is, without asking for its place', async () => {
    const manifest = await remote('widgets/W/widget.json');
    expect(misplaced({ ...manifest, files: [manifest.file] }, () => { throw new Error('asked'); })).toBe(false);
  });
});

describe('writesToFolder', () => {
  it('writes the working copy\'s changes, and a misplaced file in step or pulled', () => {
    const outcomes: Outcome[] = ['none', 'record', 'forget', 'push', 'pull', 'removeFolder', 'removeLocal', 'removeBoth', 'conflict', 'leave'];
    expect(outcomes.filter((outcome) => writesToFolder(outcome, false))).toEqual(['push']);
    expect(outcomes.filter((outcome) => writesToFolder(outcome, true))).toEqual(['none', 'record', 'push', 'pull']);
  });
});

describe('inPlace', () => {
  it('takes the file at its place with the same content, unless it\'s stale', async () => {
    const found = await remote('dagboards/A.dgb');
    expect(inPlace(found, 'dagboards/A.dgb', 'h')).toBe(found.blob);
    expect(inPlace(found, 'dagboards/A.dgb', 'other')).toBeUndefined();
    expect(inPlace(found, 'dagboards/B.dgb', 'h')).toBeUndefined();
    expect(inPlace({ ...found, stale: true }, 'dagboards/A.dgb', 'h')).toBeUndefined();
    expect(inPlace(undefined, 'dagboards/A.dgb', 'h')).toBeUndefined();
  });
});

describe('removedFiles', () => {
  it('removes a file, or the files of a widget\'s folder its widget names', async () => {
    const [manifest, script, own] = await files('widgets/W/widget.json', 'widgets/W/widget.js', 'widgets/W/src/main.ts');
    const contents = new Map([[manifest!.path, new Uint8Array()], [script!.path, new Uint8Array()]]);
    const widget = { ...(await remote('widgets/W/widget.json')), file: manifest!, files: [manifest!, script!, own!], contents };
    expect(removedFiles(widget).map(({ path }) => path)).toEqual(['widgets/W/widget.json', 'widgets/W/widget.js']);
    const single = await remote('dagboards/A.dgb');
    expect(removedFiles(single)).toEqual([single.file]);
  });
});

describe('widgetFilesGone', () => {
  it('removes the widget\'s files the new one doesn\'t name, or its package file', async () => {
    const [manifest, old, own] = await files('widgets/W/widget.json', 'widgets/W/old.js', 'widgets/W/src/main.ts');
    const contents = new Map([[manifest!.path, new Uint8Array()], [old!.path, new Uint8Array()]]);
    const widget = { ...(await remote('widgets/W/widget.json')), file: manifest!, files: [manifest!, old!, own!], contents };
    const writing = new Map([['widgets/W/widget.json', new Uint8Array()], ['widgets/W/widget.js', new Uint8Array()]]);
    expect(widgetFilesGone(widget, false, writing).map(({ path }) => path)).toEqual(['widgets/W/old.js']);
    expect(widgetFilesGone(widget, true, new Map())).toEqual([]);
    expect(widgetFilesGone(undefined, false, writing)).toEqual([]);
    const packageFile = await remote('.dagboard/widgets/w.tgz');
    expect(widgetFilesGone(packageFile, false, writing)).toEqual([packageFile.file]);
  });
});

describe('deepestFirst', () => {
  it('orders folders deepest first, then by name, once each', () => {
    expect(deepestFirst(['a', 'a/b/c', 'b/a', 'a/b', 'a/a', 'a/b'])).toEqual(['a/b/c', 'a/a', 'a/b', 'b/a', 'a']);
  });
});
