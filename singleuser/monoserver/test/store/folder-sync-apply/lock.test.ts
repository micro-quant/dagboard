// What the lock a folder's sync writes is made from: the dagboards on either side that may name a
// library's commit, a commit's pinning dagboard, and the dagboards, bricks and widgets the folder
// holds once the sync is done.

import { create } from '@bufbuild/protobuf';
import { DagboardSchema, type Dagboard } from '@microquant/contracts/shared/dagboard';
import { FunctionMetadataSchema } from '@microquant/contracts/shared/faasd';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import { describe, expect, it } from 'vitest';
import { findFile } from '../../../src/store/folder/handles.ts';
import { dagboardsKept, functionsOf, heldParts, pinningDagboard } from '../../../src/store/folder/sync/apply/lock.ts';
import type { Local, Outcome, Part, Remote } from '../../../src/store/folder/sync/state.ts';
import { MemoryFolder } from '../memory-folder.ts';

const dagboard = (functionId: string): Dagboard =>
  create(DagboardSchema, { dag: { nodes: { 1: { union: { case: 'function', value: { functionId } } } } } });
const part = (id: string): Part => ({ kind: 'dagboard', id, dagboard: dagboard(id), searchMetadata: null });
const local = (id: string): Local => ({ part: () => part(id), hash: 'h' });

async function remote(path: string, read: Part | undefined): Promise<Remote> {
  const folder = new MemoryFolder();
  folder.put(path, '{}');
  const file = (await findFile(folder, path))!;
  return { file, blob: await file.handle.getFile(), ...(read !== undefined && { part: read }) };
}

const ids = (dagboards: Dagboard[]) => dagboards.map(({ dag }) => {
  const node = dag?.nodes[1]?.union;
  return node?.case === 'function' ? node.value.functionId : undefined;
});

describe('dagboardsKept', () => {
  it('takes each side\'s dagboard the sync keeps, by its outcome', async () => {
    const plan = new Map<string, Outcome>([
      ['dagboards/none.dgb', 'none'], ['dagboards/push.dgb', 'push'], ['dagboards/pull.dgb', 'pull'],
      ['dagboards/removeLocal.dgb', 'removeLocal'], ['dagboards/leave.dgb', 'leave'], ['bricks/x.py', 'push'],
    ]);
    const locals = new Map([...plan.keys()].map((path) => [path, local(`local ${path}`)]));
    const remotes = new Map(await Promise.all([...plan.keys()].map(async (path) => [path, await remote(path, part(`folder ${path}`))] as const)));
    const { dagboards, unread } = dagboardsKept(plan, locals, remotes);
    expect(ids(dagboards)).toEqual([
      'local dagboards/none.dgb', 'local dagboards/push.dgb', 'folder dagboards/push.dgb', 'folder dagboards/pull.dgb', 'folder dagboards/leave.dgb',
    ]);
    expect(unread).toBe(false);
  });

  it('says when a folder\'s dagboard it keeps is one it hasn\'t read', async () => {
    const plan = new Map<string, Outcome>([['dagboards/A.dgb', 'leave']]);
    expect(dagboardsKept(plan, new Map(), new Map([['dagboards/A.dgb', await remote('dagboards/A.dgb', undefined)]])).unread).toBe(true);
  });
});

describe('pinningDagboard', () => {
  it('names one brick of the commit', () => {
    const [id] = ids([pinningDagboard({ repo: 'github.com/acme/lib', commit: 'c'.repeat(40) })]);
    expect(id).toContain('c'.repeat(40));
  });
});

describe('heldParts and functionsOf', () => {
  const pkg: WidgetPackage = {
    manifest: {
      manifestVersion: 1, name: '@acme/w', version: '1.0.0', license: 'MIT', repository: 'https://github.com/acme/w', script: 'widget.js',
      widget: { kind: 'visualization', subType: 'Line', icon: 'tabler:chart-line', inputs: [], outputs: [], settings: [] },
    },
    script: 'draw()',
  };
  const pin = { name: '@acme/w', version: '1.0.0', sha256: '0'.repeat(64) };
  const metadata = create(FunctionMetadataSchema);

  it('takes the dagboards, the bricks with the metadata of those brought in, and the widgets from outside', () => {
    const held: Part[] = [
      part('A'), { kind: 'brick', name: 'synced', code: 's' }, { kind: 'brick', name: 'left', code: 'l' },
      { kind: 'widget', pkg, pin, size: 1, file: new Uint8Array(), ref: 'npm:@acme/w@1.0.0' }, { kind: 'widget', pkg, pin, size: 1, file: new Uint8Array() },
    ];
    const synced = new Map<string, Part>([['lib/synced.py', held[1]!]]);
    const kept = new Map([['synced', metadata], ['left', metadata]]);
    const { dagboards, bricks, widgets } = heldParts(held, synced, kept, 'lib');
    expect(ids(dagboards)).toEqual(['A']);
    expect(bricks).toEqual([{ name: 'synced', code: 's', metadata }, { name: 'left', code: 'l', metadata: undefined }]);
    expect(widgets).toEqual([{ pkg, ref: 'npm:@acme/w@1.0.0' }]);
    expect(functionsOf(bricks).map(({ id, info }) => [id, info.code])).toEqual([['_private/synced', 's']]);
  });
});
