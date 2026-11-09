// The sources the user lets outside widget packages come from: none at first, npm's
// public registry added once, and no other, its object gone once the last is removed, the packages
// installed kept when their source is removed, and the methods over the port router. The
// publishers the user allows packages from, kept beside them, and their methods. And a package
// installed by its name from npm's registry, over a fake registry and a fake Sigstore: only
// once the user added it, from a publisher the user allows and with provenance, checked
// against the registry's SHA-512 and its widget.json's name and version, with the registry's
// failures, and kept with its reference, registry and provenance; and checked first without
// installing it, then installed only as the file checked.

import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import type { Fetch } from '@microquant/contracts/npm-registry';
import { fakeSigstore, type FakeSigstore } from '@microquant/contracts/provenance-testing';
import { Client, Code, RpcError, serve } from '@microquant/contracts/rpc';
import {
  ADD_ALLOWED_PUBLISHER, ADD_PACKAGE_SOURCE, CHECK_FROM_SOURCE, INSTALL_FROM_SOURCE, LIST_ALLOWED_PUBLISHERS, LIST_PACKAGE_SOURCES, LIST_WIDGETS,
  NPM_REGISTRY, REMOVE_ALLOWED_PUBLISHER, REMOVE_PACKAGE_SOURCE, sha256Hex, writePackageFile, type AddAllowedPublisherRequest,
  type AddPackageSourceRequest, type CheckedPackage, type InstalledWidget,
} from '@microquant/contracts/widget-packages';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createRouter } from '../../src/router.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { InstalledWidgets, PACKAGE_SOURCES, PackageSources } from '../../src/widgets/index.ts';

const NOW = new Date('2026-10-20T22:30:00.000Z');
const NPM = { kind: 'npm', url: NPM_REGISTRY, added: NOW.toISOString() } as const;

const open: (() => void)[] = [];
afterEach(() => open.splice(0).forEach((close) => close()));

function setup(): { store: ObjectStore; sources: PackageSources } {
  const store = new ObjectStore({ indexedDB: new IDBFactory(), name: 'test', now: () => NOW, persist: async () => true });
  open.push(() => store.close());
  return { store, sources: new PackageSources({ store, now: () => NOW }) };
}

async function rejection(promise: Promise<unknown>): Promise<RpcError> {
  const err = await promise.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(RpcError);
  return err as RpcError;
}

const stored = (store: ObjectStore) => store.get(PACKAGE_SOURCES.type, PACKAGE_SOURCES.id).then(({ object }) => object, (err: RpcError) => err.code);

describe('the sources of widget packages', () => {
  it("are none until the user adds npm's registry, which is kept in the workspace, once", async () => {
    const { store, sources } = setup();
    expect(await sources.list()).toEqual([]);
    expect(await stored(store)).toBe(Code.NOT_FOUND);

    await expect(sources.add({ kind: 'npm', url: NPM_REGISTRY })).resolves.toEqual(NPM);
    expect(await sources.list()).toEqual([NPM]);
    expect(await stored(store)).toEqual({ '@type': 'google.protobuf.Struct', sources: [NPM] });

    // Added again, or with a trailing slash, it's the one there
    const later = new PackageSources({ store, now: () => new Date('2026-10-21T09:00:00.000Z') });
    await expect(later.add({ kind: 'npm', url: `${NPM_REGISTRY}/` })).resolves.toEqual(NPM);
    expect(await later.list()).toEqual([NPM]);
  });

  it("refuse any other, for now", async () => {
    const { sources } = setup();
    for (const request of [
      { kind: 'npm', url: 'https://npm.example.com' },
      { kind: 'npm', url: 'http://registry.npmjs.org' },
      { kind: 'github', url: NPM_REGISTRY },
    ]) {
      expect(await rejection(sources.add(request as AddPackageSourceRequest))).toMatchObject({
        code: Code.INVALID_ARGUMENT, message: `The only source packages may come from, for now, is npm's public registry, ${NPM_REGISTRY}`,
      });
    }
    expect(await sources.list()).toEqual([]);
  });

  it('are removed by URL, the last one with its object, keeping the packages installed, and say when one isn\'t there', async () => {
    const { store, sources } = setup();
    const widgets = new InstalledWidgets({ store, now: () => NOW });
    await sources.add({ kind: 'npm', url: NPM_REGISTRY });
    await widgets.install(await writePackageFile({
      manifest: {
        manifestVersion: 1, name: '@acme/symbol', version: '1.0.0', license: 'MIT', repository: 'https://github.com/acme/symbol', script: 'widget.js',
        widget: { kind: 'input', subType: 'Symbol Input', icon: 'tabler:typography', inputs: [], outputs: [{ name: '', type: 'str', container: 'scalar' }], settings: [] },
      },
      script: 'ask()',
    }), 'npm @acme/symbol@1.0.0');

    await sources.remove(NPM_REGISTRY);
    expect(await sources.list()).toEqual([]);
    expect(await stored(store)).toBe(Code.NOT_FOUND);
    expect((await widgets.list()).map(({ record, pkg }) => [record.name, pkg !== undefined])).toEqual([['@acme/symbol', true]]);
    expect(await rejection(sources.remove(NPM_REGISTRY))).toMatchObject({ code: Code.NOT_FOUND, message: `${NPM_REGISTRY} isn't a source` });
  });

  it("refuse an object that doesn't hold them", async () => {
    const { store, sources } = setup();
    await store.save({ type: PACKAGE_SOURCES.type, id: PACKAGE_SOURCES.id, object: { '@type': PACKAGE_SOURCES.type, sources: [{ kind: 'npm' }] } });
    expect(await rejection(sources.list())).toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it("aren't packages: the installed list leaves their object out", async () => {
    const { store, sources } = setup();
    await sources.add({ kind: 'npm', url: NPM_REGISTRY });
    expect(await new InstalledWidgets({ store }).list()).toEqual([]);
  });
});

describe('the sources methods', () => {
  function client(): Client {
    const store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
    const { port1, port2 } = new MessageChannel();
    const stop = serve(port2, createRouter({ store }));
    const result = new Client(port1);
    open.push(() => {
      result.close();
      stop();
      port1.close();
      port2.close();
      store.close();
    });
    return result;
  }

  it('list, add and remove sources over the port', async () => {
    const c = client();
    expect(await c.unary(LIST_PACKAGE_SOURCES, {})).toEqual({ sources: [] });
    const added = await c.unary(ADD_PACKAGE_SOURCE, { kind: 'npm', url: NPM_REGISTRY });
    expect(added).toMatchObject({ kind: 'npm', url: NPM_REGISTRY, added: expect.any(String) });
    expect(await c.unary(LIST_PACKAGE_SOURCES, {})).toEqual({ sources: [added] });
    await expect(c.unary(REMOVE_PACKAGE_SOURCE, { url: NPM_REGISTRY })).resolves.toEqual({});
    expect(await c.unary(LIST_PACKAGE_SOURCES, {})).toEqual({ sources: [] });
  });

  it('refuse a request without its fields', async () => {
    const c = client();
    await expect(c.unary(ADD_PACKAGE_SOURCE, { url: NPM_REGISTRY })).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(c.unary(ADD_PACKAGE_SOURCE, { kind: 'npm' })).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(c.unary(REMOVE_PACKAGE_SOURCE, {})).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(c.unary(REMOVE_PACKAGE_SOURCE, { url: NPM_REGISTRY })).rejects.toMatchObject({ code: Code.NOT_FOUND });
  });
});

describe('the publishers packages may come from', () => {
  const ACME = { channel: 'npm', publisher: '@acme', added: NOW.toISOString() } as const;

  it('are none until the user allows one, which is kept in lower case beside the sources, once', async () => {
    const { store, sources } = setup();
    expect(await sources.listPublishers()).toEqual([]);

    await expect(sources.addPublisher({ channel: 'npm', publisher: ' @Acme ' })).resolves.toEqual(ACME);
    expect(await stored(store)).toEqual({ '@type': 'google.protobuf.Struct', sources: [], publishers: [ACME] });
    await sources.add({ kind: 'npm', url: NPM_REGISTRY });
    expect(await stored(store)).toEqual({ '@type': 'google.protobuf.Struct', sources: [NPM], publishers: [ACME] });

    const later = new PackageSources({ store, now: () => new Date('2026-10-21T12:00:00.000Z') });
    await expect(later.addPublisher({ channel: 'npm', publisher: '@acme' })).resolves.toEqual(ACME);
    const bot = await later.addPublisher({ channel: 'npm', publisher: 'acme-bot' });
    expect(bot).toEqual({ channel: 'npm', publisher: 'acme-bot', added: '2026-10-21T12:00:00.000Z' });
    expect(await later.listPublishers()).toEqual([ACME, bot]);
  });

  it('change one at a time, so changes made at once all stay', async () => {
    const { sources } = setup();
    await sources.addPublisher({ channel: 'npm', publisher: '@gone' });
    await Promise.all([
      sources.add({ kind: 'npm', url: NPM_REGISTRY }),
      sources.addPublisher({ channel: 'npm', publisher: '@acme' }),
      sources.removePublisher({ channel: 'npm', publisher: '@gone' }),
      sources.addPublisher({ channel: 'npm', publisher: 'acme-bot' }),
    ]);
    expect(await sources.list()).toEqual([NPM]);
    expect((await sources.listPublishers()).map(({ publisher }) => publisher)).toEqual(['@acme', 'acme-bot']);
  });

  it("refuse one npm doesn't spell so, or of another channel", async () => {
    const { sources } = setup();
    for (const publisher of ['', '@', 'acme corp', '@acme/candlestick', '-acme', 'a'.repeat(215)]) {
      expect(await rejection(sources.addPublisher({ channel: 'npm', publisher }))).toMatchObject({
        code: Code.INVALID_ARGUMENT, message: `${JSON.stringify(publisher)} isn't an npm scope, such as @acme, or an npm user's name, such as acme-bot`,
      });
    }
    expect(await rejection(sources.addPublisher({ channel: 'pypi', publisher: 'acme' } as unknown as AddAllowedPublisherRequest))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await sources.listPublishers()).toEqual([]);
  });

  it("are removed, their object with the last of them and the sources, and say when one isn't allowed", async () => {
    const { store, sources } = setup();
    await sources.addPublisher({ channel: 'npm', publisher: '@acme' });
    await sources.add({ kind: 'npm', url: NPM_REGISTRY });
    await sources.remove(NPM_REGISTRY);
    expect(await sources.listPublishers()).toEqual([ACME]);

    await sources.removePublisher({ channel: 'npm', publisher: '@ACME' });
    expect(await sources.listPublishers()).toEqual([]);
    expect(await stored(store)).toBe(Code.NOT_FOUND);
    expect(await rejection(sources.removePublisher({ channel: 'npm', publisher: '@acme' }))).toMatchObject({
      code: Code.NOT_FOUND, message: "@acme isn't a publisher you allow",
    });
  });

  it("refuse an object that doesn't hold them", async () => {
    const { store, sources } = setup();
    await store.save({ type: PACKAGE_SOURCES.type, id: PACKAGE_SOURCES.id, object: { '@type': PACKAGE_SOURCES.type, sources: [], publishers: [{ channel: 'npm', publisher: 'Acme Corp', added: NOW.toISOString() }] } });
    expect(await rejection(sources.listPublishers())).toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await rejection(sources.list())).toMatchObject({ code: Code.INVALID_ARGUMENT });
  });
});

describe('the publishers methods', () => {
  function client(): Client {
    const store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
    const { port1, port2 } = new MessageChannel();
    const stop = serve(port2, createRouter({ store }));
    const result = new Client(port1);
    open.push(() => {
      result.close();
      stop();
      port1.close();
      port2.close();
      store.close();
    });
    return result;
  }

  it('list, add and remove publishers over the port', async () => {
    const c = client();
    expect(await c.unary(LIST_ALLOWED_PUBLISHERS, {})).toEqual({ publishers: [] });
    const added = await c.unary(ADD_ALLOWED_PUBLISHER, { channel: 'npm', publisher: '@acme' });
    expect(added).toMatchObject({ channel: 'npm', publisher: '@acme', added: expect.any(String) });
    expect(await c.unary(LIST_ALLOWED_PUBLISHERS, {})).toEqual({ publishers: [added] });
    await expect(c.unary(REMOVE_ALLOWED_PUBLISHER, { channel: 'npm', publisher: '@acme' })).resolves.toEqual({});
    expect(await c.unary(LIST_ALLOWED_PUBLISHERS, {})).toEqual({ publishers: [] });
  });

  it('refuse a request without its fields', async () => {
    const c = client();
    await expect(c.unary(ADD_ALLOWED_PUBLISHER, { publisher: '@acme' })).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(c.unary(ADD_ALLOWED_PUBLISHER, { channel: 'npm' })).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(c.unary(REMOVE_ALLOWED_PUBLISHER, { channel: 'npm' })).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(c.unary(REMOVE_ALLOWED_PUBLISHER, { channel: 'npm', publisher: '@acme' })).rejects.toMatchObject({ code: Code.NOT_FOUND });
  });
});

describe('a package installed from npm by its name', () => {
  const SYMBOL: WidgetPackage = {
    manifest: {
      manifestVersion: 1, name: '@acme/symbol', version: '1.0.0', license: 'MIT', repository: 'https://github.com/acme/symbol', script: 'widget.js',
      widget: { kind: 'input', subType: 'Symbol Input', icon: 'tabler:typography', inputs: [], outputs: [{ name: '', type: 'str', container: 'scalar' }], settings: [] },
    },
    script: 'ask()',
  };
  const TARBALL = `${NPM_REGISTRY}/@acme/symbol/-/symbol-1.0.0.tgz`;
  const sha512 = (file: Uint8Array) => createHash('sha512').update(file).digest('base64');

  let sigstore: FakeSigstore;
  beforeAll(async () => {
    sigstore = await fakeSigstore();
  });

  /** The fake Sigstore's attestation of `file` as the package `name` 1.0.0, as npm answers it. */
  const attested = (file: Uint8Array, name = '@acme/symbol') => sigstore.attest({ name, version: '1.0.0', sha512: sha512(file) });

  /**
   * npm's registry, faked: `name` 1.0.0, maintained by acme-bot, whose tarball is `file`, with
   * `attestations` when given, and the URLs asked for.
   */
  function npm(file: Uint8Array, { name = '@acme/symbol', attestations }: { name?: string; attestations?: unknown } = {}): { fetch: Fetch; asked: string[] } {
    const asked: string[] = [];
    const attestationsUrl = `${NPM_REGISTRY}/-/npm/v1/attestations/${name}@1.0.0`;
    const document = {
      name, version: '1.0.0', maintainers: [{ name: 'acme-bot', email: 'bot@acme.example.com' }],
      dist: {
        tarball: TARBALL, integrity: `sha512-${sha512(file)}`,
        ...(attestations !== undefined && { attestations: { url: attestationsUrl, provenance: { predicateType: 'https://slsa.dev/provenance/v1' } } }),
      },
    };
    const fetch: Fetch = async (url) => {
      asked.push(url);
      if (url === `${NPM_REGISTRY}/${name}/latest` || url === `${NPM_REGISTRY}/${name}/1.0.0`) {
        return new Response(JSON.stringify(document));
      }
      if (url === attestationsUrl && attestations !== undefined) {
        return new Response(JSON.stringify(attestations));
      }
      return url === TARBALL ? new Response(file as Uint8Array<ArrayBuffer>) : new Response('{"error":"Not found"}', { status: 404 });
    };
    return { fetch, asked };
  }

  /** A client of a router that downloads with `fetch`, verifying against the fake Sigstore, whose user added npm and allows `publishers`. */
  async function client(fetch: Fetch, publishers = ['@acme']): Promise<Client> {
    const store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
    const { port1, port2 } = new MessageChannel();
    const stop = serve(port2, createRouter({ store, packageFetch: fetch, packageTrustedRoot: sigstore.trustedRoot }));
    const result = new Client(port1);
    open.push(() => {
      result.close();
      stop();
      port1.close();
      port2.close();
      store.close();
    });
    for (const publisher of publishers) {
      await result.unary(ADD_ALLOWED_PUBLISHER, { channel: 'npm', publisher });
    }
    return result;
  }

  it('downloads nothing until the user adds npm as a source', async () => {
    const file = await writePackageFile(SYMBOL);
    const { fetch, asked } = npm(file, { attestations: await attested(file) });
    const c = await client(fetch);
    await expect(c.unary(INSTALL_FROM_SOURCE, { source: NPM_REGISTRY, name: '@acme/symbol' })).rejects.toMatchObject({
      code: Code.FAILED_PRECONDITION, message: `${NPM_REGISTRY} isn't a package registry yet: add it under Package registries in Settings' Widgets section first`,
    });
    expect(asked).toEqual([]);
  });

  it('installs its latest version, or an exact one, pinned, with where it came from, its reference, the registry and its provenance', async () => {
    const file = await writePackageFile(SYMBOL);
    const { fetch, asked } = npm(file, { attestations: await attested(file) });
    const c = await client(fetch);
    await c.unary(ADD_PACKAGE_SOURCE, { kind: 'npm', url: NPM_REGISTRY });
    const installed = (await c.unary(INSTALL_FROM_SOURCE, { source: NPM_REGISTRY, name: '@acme/symbol' })) as InstalledWidget;
    expect(installed).toMatchObject({
      record: {
        name: '@acme/symbol', version: '1.0.0', sha256: await sha256Hex(file), size: file.length, source: 'registry.npmjs.org/@acme/symbol',
        ref: 'npm:@acme/symbol@1.0.0', registry: NPM_REGISTRY,
        provenance: {
          repository: 'https://github.com/acme/symbol', commit: 'a'.repeat(40),
          workflow: 'https://github.com/acme/symbol/.github/workflows/release.yml@refs/tags/v1.0.0',
        },
      },
      pkg: SYMBOL,
    });
    expect(await c.unary(LIST_WIDGETS, {})).toEqual({ widgets: [installed] });
    await c.unary(INSTALL_FROM_SOURCE, { source: NPM_REGISTRY, name: '@acme/symbol', version: '1.0.0' });
    const attestations = `${NPM_REGISTRY}/-/npm/v1/attestations/@acme/symbol@1.0.0`;
    expect(asked).toEqual([`${NPM_REGISTRY}/@acme/symbol/latest`, attestations, TARBALL, `${NPM_REGISTRY}/@acme/symbol/1.0.0`, attestations, TARBALL]);
  });

  it('installs one a maintainer the user allows publishes', async () => {
    const file = await writePackageFile(SYMBOL);
    const c = await client(npm(file, { attestations: await attested(file) }).fetch, ['acme-bot']);
    await c.unary(ADD_PACKAGE_SOURCE, { kind: 'npm', url: NPM_REGISTRY });
    await expect(c.unary(INSTALL_FROM_SOURCE, { source: NPM_REGISTRY, name: '@acme/symbol' })).resolves.toMatchObject({ record: { ref: 'npm:@acme/symbol@1.0.0' } });
  });

  it("refuses one from a publisher the user doesn't allow, or without provenance, saying which check failed, before downloading it", async () => {
    const file = await writePackageFile(SYMBOL);
    const other = npm(file, { attestations: await attested(file) });
    const c = await client(other.fetch, ['@other']);
    await c.unary(ADD_PACKAGE_SOURCE, { kind: 'npm', url: NPM_REGISTRY });
    await expect(c.unary(INSTALL_FROM_SOURCE, { source: NPM_REGISTRY, name: '@acme/symbol' })).rejects.toMatchObject({
      code: Code.FAILED_PRECONDITION, message: "@acme/symbol@1.0.0 isn't from a publisher you allow: allow its scope, @acme, or a maintainer, acme-bot",
    });

    const unattested = npm(file);
    const d = await client(unattested.fetch);
    await d.unary(ADD_PACKAGE_SOURCE, { kind: 'npm', url: NPM_REGISTRY });
    await expect(d.unary(INSTALL_FROM_SOURCE, { source: NPM_REGISTRY, name: '@acme/symbol' })).rejects.toMatchObject({
      code: Code.FAILED_PRECONDITION, message: '@acme/symbol@1.0.0 has no provenance attestation, which links a package to the repo and commit it was built from',
    });
    expect([...other.asked, ...unattested.asked]).not.toContain(TARBALL);
    expect(await d.unary(LIST_WIDGETS, {})).toEqual({ widgets: [] });
  });

  it("refuses a package whose widget.json names another, and says why the registry didn't give one", async () => {
    // npm's @acme/other holds @acme/symbol's widget.json
    const file = await writePackageFile(SYMBOL);
    const c = await client(npm(file, { name: '@acme/other', attestations: await attested(file, '@acme/other') }).fetch);
    await c.unary(ADD_PACKAGE_SOURCE, { kind: 'npm', url: NPM_REGISTRY });
    await expect(c.unary(INSTALL_FROM_SOURCE, { source: NPM_REGISTRY, name: '@acme/other' })).rejects.toMatchObject({
      code: Code.INVALID_ARGUMENT,
      message: "registry.npmjs.org/@acme/other holds @acme/symbol 1.0.0, whose widget.json doesn't name the package @acme/other 1.0.0",
    });
    await expect(c.unary(INSTALL_FROM_SOURCE, { source: NPM_REGISTRY, name: '@acme/nothing' })).rejects.toMatchObject({ code: Code.NOT_FOUND });
    await expect(c.unary(INSTALL_FROM_SOURCE, { source: NPM_REGISTRY, name: 'Not A Name' })).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await c.unary(LIST_WIDGETS, {})).toEqual({ widgets: [] });
  });

  it('checks one without installing it, with its pin, package, reference, registry and provenance, and then installs only the file checked', async () => {
    const file = await writePackageFile(SYMBOL);
    const c = await client(npm(file, { attestations: await attested(file) }).fetch);
    await c.unary(ADD_PACKAGE_SOURCE, { kind: 'npm', url: NPM_REGISTRY });
    const checked = (await c.unary(CHECK_FROM_SOURCE, { source: NPM_REGISTRY, name: '@acme/symbol' })) as CheckedPackage;
    expect(checked).toEqual({
      pin: { name: '@acme/symbol', version: '1.0.0', sha256: await sha256Hex(file) },
      pkg: SYMBOL,
      ref: 'npm:@acme/symbol@1.0.0',
      registry: NPM_REGISTRY,
      provenance: {
        repository: 'https://github.com/acme/symbol', commit: 'a'.repeat(40),
        workflow: 'https://github.com/acme/symbol/.github/workflows/release.yml@refs/tags/v1.0.0',
      },
    });
    expect(await c.unary(LIST_WIDGETS, {})).toEqual({ widgets: [] });

    const { name, version, sha256 } = checked.pin;
    await expect(c.unary(INSTALL_FROM_SOURCE, { source: NPM_REGISTRY, name, version, sha256: 'f'.repeat(64) })).rejects.toMatchObject({
      code: Code.FAILED_PRECONDITION, message: "@acme/symbol 1.0.0 isn't the package that was checked: its file's SHA-256 changed since. Check it again.",
    });
    await expect(c.unary(INSTALL_FROM_SOURCE, { source: NPM_REGISTRY, name, version, sha256: 'F'.repeat(64) })).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await c.unary(LIST_WIDGETS, {})).toEqual({ widgets: [] });
    await expect(c.unary(INSTALL_FROM_SOURCE, { source: NPM_REGISTRY, name, version, sha256 })).resolves.toMatchObject({
      record: { name, version, sha256, ref: checked.ref, registry: NPM_REGISTRY, provenance: checked.provenance },
    });
  });

  it('checks one as an install does, refusing what it refuses', async () => {
    const file = await writePackageFile(SYMBOL);
    const other = await client(npm(file, { attestations: await attested(file) }).fetch, ['@other']);
    await expect(other.unary(CHECK_FROM_SOURCE, { source: NPM_REGISTRY, name: '@acme/symbol' })).rejects.toMatchObject({ code: Code.FAILED_PRECONDITION });
    await other.unary(ADD_PACKAGE_SOURCE, { kind: 'npm', url: NPM_REGISTRY });
    await expect(other.unary(CHECK_FROM_SOURCE, { source: NPM_REGISTRY, name: '@acme/symbol' })).rejects.toMatchObject({
      code: Code.FAILED_PRECONDITION, message: "@acme/symbol@1.0.0 isn't from a publisher you allow: allow its scope, @acme, or a maintainer, acme-bot",
    });

    const c = await client(npm(file, { name: '@acme/other', attestations: await attested(file, '@acme/other') }).fetch);
    await c.unary(ADD_PACKAGE_SOURCE, { kind: 'npm', url: NPM_REGISTRY });
    await expect(c.unary(CHECK_FROM_SOURCE, { source: NPM_REGISTRY, name: '@acme/other' })).rejects.toMatchObject({
      code: Code.INVALID_ARGUMENT,
      message: "registry.npmjs.org/@acme/other holds @acme/symbol 1.0.0, whose widget.json doesn't name the package @acme/other 1.0.0",
    });
    await expect(c.unary(CHECK_FROM_SOURCE, { source: NPM_REGISTRY, name: '@acme/nothing' })).rejects.toMatchObject({ code: Code.NOT_FOUND });
    await expect(c.unary(CHECK_FROM_SOURCE, { source: NPM_REGISTRY })).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it("refuses a tarball that isn't the one the registry's SHA-512 names", async () => {
    const file = await writePackageFile(SYMBOL);
    const { fetch } = npm(file, { attestations: await attested(file) });
    const tampered: Fetch = async (url, init) => (url === TARBALL ? new Response(new Uint8Array([0x1f, 0x8b, 0])) : fetch(url, init));
    const c = await client(tampered);
    await c.unary(ADD_PACKAGE_SOURCE, { kind: 'npm', url: NPM_REGISTRY });
    await expect(c.unary(INSTALL_FROM_SOURCE, { source: NPM_REGISTRY, name: '@acme/symbol' })).rejects.toMatchObject({ code: Code.FAILED_PRECONDITION });
    await expect(c.unary(INSTALL_FROM_SOURCE, { source: NPM_REGISTRY })).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT });
  });
});
