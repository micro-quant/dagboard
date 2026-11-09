// The sources side by side from the window's side, with the contracts' fake gateway as the
// monoserver: each method calls its singleuser.Sources method, a folder the picker gives is asked
// for to read and write, and allowing a folder again asks with the handle its listing gave.
// Without a picker there's neither. The two ends pass messages as they are, since a real handle
// survives postMessage and a test's can't.

import { FakeGateway } from '@microquant/api-core/contract';
import { serve, type Endpoint } from '@microquant/contracts/rpc';
import {
  SOURCES_ADD, SOURCES_PREVIEW, SOURCES_APPLY_UPDATE, SOURCES_COMMIT_GIT_BRICK, SOURCES_COPY_DAGBOARD, SOURCES_LIBRARY_NOTE, SOURCES_LIST, SOURCES_PINNED_COMMIT, SOURCES_PUBLISH_GIT_BRANCH,
  SOURCES_REMOVE, SOURCES_REVIEW_UPDATE, SOURCES_UPDATE, SOURCES_USAGE, type LibraryNote, type Source, type SourcePreview, type SourceUpdateReview, type SourceUsage,
} from '@microquant/contracts/sources';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkerBackend, type FolderPicker, type PickedFolder, type WorkerBackend } from '../src/index.ts';
import { Device } from './storage.ts';

// Two ends that deliver each other's messages as they are, a task later, as a MessagePort would
function pair(): [Endpoint, Endpoint] {
  const targets = [new EventTarget(), new EventTarget()];
  const end = (own: EventTarget, other: EventTarget): Endpoint => ({
    postMessage: (data) => setTimeout(() => other.dispatchEvent(Object.assign(new Event('message'), { data }))),
    addEventListener: (type, listener) => own.addEventListener(type, listener),
    removeEventListener: (type, listener) => own.removeEventListener(type, listener),
  });
  return [end(targets[0], targets[1]), end(targets[1], targets[0])];
}

let closing: (() => void)[] = [];
afterEach(() => {
  closing.forEach((close) => close());
  closing = [];
});

function connect(gateway: FakeGateway, picker: FolderPicker | null = null): WorkerBackend {
  const [window, monoserver] = pair();
  const stop = serve(monoserver, gateway);
  const backend = createWorkerBackend(window, { keyStorage: new Device().tab(), storageManager: null, folderPicker: picker, page: null });
  closing.push(() => {
    backend.close();
    stop();
  });
  return backend;
}

const RATES: Source = {
  namespace: 'rates', kind: 'folder', title: 'Rates', access: 'read-write', library: 'rates', published: false, location: 'Rates',
  added: '2026-10-21T16:00:00.000Z', status: { writable: true },
};

describe('the sources side by side, from the window', () => {
  it('calls the monoserver for each method', async () => {
    const copied = { pinned: [], data: [] };
    const committed = { brick: `github.com/acme/rates@${'c'.repeat(40)}/fx.convert`, commit: 'c'.repeat(40), branch: 'rates-fx' };
    const edit = { brick: `github.com/acme/rates@${'a'.repeat(40)}/fx.convert`, code: 'def handle(x: float) -> float: return x\n', dagboard: 'FX' };
    const publish = { brick: committed.brick, to: { host: 'github.com' as const, path: 'ada/rates' }, dryRun: true };
    const published = { branch: 'rates-fx', base: 'a'.repeat(40), commits: ['Change fx.convert'] };
    const pin = { repo: 'github.com/acme/rates', commit: 'a'.repeat(40), tag: 'v1.0.0' };
    const review: SourceUpdateReview = { namespace: 'rates', from: 'a'.repeat(40), to: 'b'.repeat(40), commits: ['Faster rates'], files: [], skipped: [] };
    const usage: SourceUsage = { namespace: 'rates', using: [{ source: 'workspace', id: 'Pricing' }], own: ['FX'] };
    const note: LibraryNote = { built: '2026.3.1', app: '2026.10.1', changed: ['_root.lib/examples/stats.fit'], removed: [], complete: true };
    const preview: SourcePreview = { title: 'acme/rates', library: 'rates', access: 'read-only', workspace: 'py-2026.10', differences: [], blocked: false };
    const gateway = new FakeGateway()
      .answer(SOURCES_LIST, () => ({ sources: [RATES], kinds: ['folder'] }))
      .answer(SOURCES_ADD, () => RATES)
      .answer(SOURCES_PREVIEW, () => preview)
      .answer(SOURCES_UPDATE, () => ({ ...RATES, title: 'FX rates' }))
      .answer(SOURCES_REMOVE, () => ({}))
      .answer(SOURCES_COPY_DAGBOARD, () => ({ id: 'FX', ...copied }))
      .answer(SOURCES_COMMIT_GIT_BRICK, () => committed)
      .answer(SOURCES_PUBLISH_GIT_BRANCH, () => published)
      .answer(SOURCES_PINNED_COMMIT, () => pin)
      .answer(SOURCES_REVIEW_UPDATE, () => review)
      .answer(SOURCES_APPLY_UPDATE, () => ({ ...RATES, status: { writable: false, version: review.to } }))
      .answer(SOURCES_LIBRARY_NOTE, () => note)
      .answer(SOURCES_USAGE, () => usage);
    const { workspaceSources } = connect(gateway);

    await expect(workspaceSources.list()).resolves.toEqual({ sources: [RATES], kinds: ['folder'] });
    await expect(workspaceSources.add({ kind: 'git', repo: 'https://github.com/acme/rates' })).resolves.toEqual(RATES);
    await expect(workspaceSources.preview!({ kind: 'git', repo: 'https://github.com/acme/rates' })).resolves.toEqual(preview);
    await expect(workspaceSources.update({ namespace: 'rates', title: 'FX rates' })).resolves.toMatchObject({ title: 'FX rates' });
    await expect(workspaceSources.remove('rates')).resolves.toBeUndefined();
    await expect(workspaceSources.remove('rates', { removePinned: true })).resolves.toBeUndefined();
    await expect(workspaceSources.usage!('rates')).resolves.toEqual(usage);
    await expect(workspaceSources.copyDagboard({ from: 'rates', id: 'FX', to: 'workspace', move: true })).resolves.toEqual({ id: 'FX', ...copied });
    await expect(workspaceSources.commitGitBrick(edit)).resolves.toEqual(committed);
    await expect(workspaceSources.publishGitBranch(publish)).resolves.toEqual(published);
    await expect(workspaceSources.pinnedCommit({ repo: 'github.com/Acme/Rates', commit: pin.commit })).resolves.toEqual(pin);
    await expect(workspaceSources.reviewUpdate('rates')).resolves.toEqual(review);
    await expect(workspaceSources.applyUpdate({ namespace: 'rates', version: review.to })).resolves.toMatchObject({ status: { version: review.to } });
    await expect(workspaceSources.libraryNote!({ org: '_root', bucket: 'rates', id: 'FX' })).resolves.toEqual(note);

    expect(gateway.callsTo(SOURCES_LIST).map(({ body }) => body)).toEqual([{}]);
    expect(gateway.callsTo(SOURCES_ADD).map(({ body }) => body)).toEqual([{ kind: 'git', repo: 'https://github.com/acme/rates' }]);
    expect(gateway.callsTo(SOURCES_PREVIEW).map(({ body }) => body)).toEqual([{ kind: 'git', repo: 'https://github.com/acme/rates' }]);
    expect(gateway.callsTo(SOURCES_REMOVE).map(({ body }) => body)).toEqual([{ namespace: 'rates' }, { namespace: 'rates', removePinned: true }]);
    expect(gateway.callsTo(SOURCES_USAGE).map(({ body }) => body)).toEqual([{ namespace: 'rates' }]);
    expect(gateway.callsTo(SOURCES_COPY_DAGBOARD).map(({ body }) => body)).toEqual([{ from: 'rates', id: 'FX', to: 'workspace', move: true }]);
    expect(gateway.callsTo(SOURCES_COMMIT_GIT_BRICK).map(({ body }) => body)).toEqual([edit]);
    expect(gateway.callsTo(SOURCES_PUBLISH_GIT_BRANCH).map(({ body }) => body)).toEqual([publish]);
    expect(gateway.callsTo(SOURCES_PINNED_COMMIT).map(({ body }) => body)).toEqual([{ repo: 'github.com/Acme/Rates', commit: pin.commit }]);
    expect(gateway.callsTo(SOURCES_REVIEW_UPDATE).map(({ body }) => body)).toEqual([{ namespace: 'rates' }]);
    expect(gateway.callsTo(SOURCES_APPLY_UPDATE).map(({ body }) => body)).toEqual([{ namespace: 'rates', version: review.to }]);
    expect(gateway.callsTo(SOURCES_LIBRARY_NOTE).map(({ body }) => body)).toEqual([{ bucket: 'rates', id: 'FX' }]);
  });

  it('picks a folder to read and write, or none once the user closes the picker', async () => {
    const folder: PickedFolder = { kind: 'directory', name: 'Rates' };
    const picker = vi.fn<FolderPicker>()
      .mockResolvedValueOnce(folder)
      .mockRejectedValueOnce(new DOMException('The user aborted a request.', 'AbortError'));
    const { workspaceSources } = connect(new FakeGateway(), picker);

    await expect(workspaceSources.pickFolder!()).resolves.toBe(folder);
    await expect(workspaceSources.pickFolder!()).resolves.toBeUndefined();
    expect(picker.mock.calls).toEqual([[{ id: 'microquant-folder-source', mode: 'readwrite' }], [{ id: 'microquant-folder-source', mode: 'readwrite' }]]);
  });

  it("asks for write access to a folder again with the handle its listing gave", async () => {
    const requestPermission = vi.fn<NonNullable<PickedFolder['requestPermission']>>().mockResolvedValueOnce('granted').mockResolvedValueOnce('denied');
    const handle: PickedFolder = { kind: 'directory', name: 'Rates', requestPermission };
    const { workspaceSources } = connect(new FakeGateway(), vi.fn<FolderPicker>());

    await expect(workspaceSources.allowFolder!({ ...RATES, handle })).resolves.toBe(true);
    await expect(workspaceSources.allowFolder!({ ...RATES, handle })).resolves.toBe(false);
    await expect(workspaceSources.allowFolder!(RATES)).resolves.toBe(false);
    expect(requestPermission.mock.calls).toEqual([[{ mode: 'readwrite' }], [{ mode: 'readwrite' }]]);
  });

  it('asks for read access alone to a read-only folder source again, which the app never writes to', async () => {
    const requestPermission = vi.fn<NonNullable<PickedFolder['requestPermission']>>().mockResolvedValue('granted');
    const handle: PickedFolder = { kind: 'directory', name: 'Rates', requestPermission };
    const { workspaceSources } = connect(new FakeGateway(), vi.fn<FolderPicker>());

    await expect(workspaceSources.allowFolder!({ ...RATES, access: 'read-only', handle })).resolves.toBe(true);
    expect(requestPermission.mock.calls).toEqual([[{ mode: 'read' }]]);
  });

  it('has no folders without a picker', () => {
    const { workspaceSources } = connect(new FakeGateway());
    expect(workspaceSources.pickFolder).toBeUndefined();
    expect(workspaceSources.allowFolder).toBeUndefined();
  });
});
