// The outside widget packages the workspace keeps: installing a package file, its
// record and pin, with the reference, registry and provenance of one from a source, the
// check on each read, the types a package may not take, replacing and removing one, and the
// Widgets methods over the port router, which install no file the user picks.

import 'fake-indexeddb/auto';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { JsonObject } from '@bufbuild/protobuf';
import { IDBFactory } from 'fake-indexeddb';
import { widgetCatalog } from '@microquant/contracts/ai';
import { Client, Code, RpcError, serve } from '@microquant/contracts/rpc';
import {
  LIST_WIDGETS, REMOVE_WIDGET, sha256Hex, writePackageFile, type ListWidgetsResponse,
} from '@microquant/contracts/widget-packages';
import type { WidgetManifest, WidgetPackage } from '@microquant/contracts/widgets';
import { afterEach, describe, expect, it } from 'vitest';
import { createRouter } from '../../src/router.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { InstalledWidgets, WIDGET_TYPE, widgetKey } from '../../src/widgets/index.ts';

const NOW = new Date('2026-10-20T15:00:00.000Z');

const widgetPackage = (changes: Partial<WidgetManifest> = {}, subType = 'Candlestick'): WidgetPackage => ({
  manifest: {
    manifestVersion: 1,
    name: '@acme/candlestick',
    version: '1.2.0',
    license: 'MIT',
    repository: 'https://github.com/acme/candlestick',
    script: 'widget.js',
    widget: {
      kind: 'visualization',
      subType,
      icon: 'tabler:chart-candle',
      inputs: [{ name: '', type: 'float', container: 'series' }],
      outputs: [],
      settings: [],
      layout: { col: 0, row: 0, w: 6, h: 4 },
    },
    ...changes,
  },
  script: 'draw()',
});

const open: (() => void)[] = [];
afterEach(() => open.splice(0).forEach((close) => close()));

function setup(): { store: ObjectStore; widgets: InstalledWidgets } {
  const store = new ObjectStore({ indexedDB: new IDBFactory(), name: 'test', now: () => NOW, persist: async () => true });
  open.push(() => store.close());
  return { store, widgets: new InstalledWidgets({ store, now: () => NOW }) };
}

async function rejection(promise: Promise<unknown>): Promise<RpcError> {
  const err = await promise.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(RpcError);
  return err as RpcError;
}

describe('installed widgets', () => {
  it('installs a package file with its pin, keeps it in the workspace, and lists it checked', async () => {
    const { store, widgets } = setup();
    const file = await writePackageFile(widgetPackage());
    const record = { name: '@acme/candlestick', version: '1.2.0', sha256: await sha256Hex(file), size: file.length, source: 'candlestick.tgz', installed: NOW.toISOString() };

    expect(await widgets.install(file, 'candlestick.tgz')).toEqual({ record, pkg: widgetPackage() });
    expect(await widgets.list()).toEqual([{ record, pkg: widgetPackage() }]);
    const { object } = await store.get(WIDGET_TYPE, 'widget/@acme/candlestick');
    expect(object).toMatchObject({ '@type': WIDGET_TYPE, ...record, file: expect.any(String) });
  });

  it("keeps a package from a source with its reference, registry and provenance, and refuses an object whose aren't so", async () => {
    const { store, widgets } = setup();
    const file = await writePackageFile(widgetPackage());
    const from = {
      ref: 'npm:@acme/candlestick@1.2.0', registry: 'https://registry.npmjs.org',
      provenance: { repository: 'https://github.com/acme/candlestick', commit: 'a'.repeat(40), workflow: 'https://github.com/acme/candlestick/.github/workflows/release.yml@refs/tags/v1.2.0' },
    };
    const { record } = await widgets.install(file, 'registry.npmjs.org/@acme/candlestick', { name: '@acme/candlestick', version: '1.2.0', ...from });
    expect(record).toEqual({
      name: '@acme/candlestick', version: '1.2.0', sha256: await sha256Hex(file), size: file.length, source: 'registry.npmjs.org/@acme/candlestick',
      installed: NOW.toISOString(), ...from,
    });
    expect(await widgets.list()).toEqual([{ record, pkg: widgetPackage() }]);

    const key = widgetKey('@acme/candlestick');
    const { object } = await store.get(key.type, key.id);
    expect(object).toMatchObject(from);
    const misspelt: JsonObject[] = [{ ref: 1 }, { registry: null }, { provenance: { repository: 'https://github.com/acme/candlestick' } }, { provenance: 'acme' }];
    for (const changes of misspelt) {
      await store.save({ ...key, object: { ...(object as JsonObject), ...changes } });
      expect(await rejection(widgets.list())).toMatchObject({ code: Code.INVALID_ARGUMENT, message: expect.stringContaining('"provenance"') });
    }
  });

  it('lists packages by name, and replaces a package of a name already installed', async () => {
    const { widgets } = setup();
    await widgets.install(await writePackageFile(widgetPackage({ name: 'zeta' }, 'Zeta')), 'zeta.tgz');
    await widgets.install(await writePackageFile(widgetPackage()), 'candlestick.tgz');
    await widgets.install(await writePackageFile(widgetPackage({ version: '2.0.0' })), 'candlestick-2.tgz');
    const listed = await widgets.list();
    expect(listed.map(({ record }) => [record.name, record.version, record.source])).toEqual([
      ['@acme/candlestick', '2.0.0', 'candlestick-2.tgz'],
      ['zeta', '1.2.0', 'zeta.tgz'],
    ]);
  });

  it("refuses a file that isn't a package, or one of a newer format", async () => {
    const { widgets } = setup();
    expect(await rejection(widgets.install(new TextEncoder().encode('not a package'), 'x.tgz'))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: expect.stringMatching(/gzipped tarball/),
    });
    // This app's writer refuses a newer manifest, so a valid package's manifest is changed in its
    // tarball: a header's checksum covers only the header
    const tar = gunzipSync(await writePackageFile(widgetPackage()));
    const text = new TextDecoder('latin1').decode(tar).replace('"manifestVersion": 1', '"manifestVersion": 9');
    const newer = new Uint8Array(gzipSync(Uint8Array.from(text, (c) => c.charCodeAt(0))));
    expect(await rejection(widgets.install(newer, 'n.tgz'))).toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringMatching(/newer/) });
    expect(await rejection(widgets.install(await writePackageFile(widgetPackage()), ' '))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await widgets.list()).toEqual([]);
  });

  it("refuses a widget whose type is a built-in widget's or another package's", async () => {
    const { widgets } = setup();
    const builtIn = widgetCatalog[0]!.subType;
    expect(await rejection(widgets.install(await writePackageFile(widgetPackage({}, builtIn)), 'b.tgz'))).toMatchObject({
      code: Code.ALREADY_EXISTS, message: `@acme/candlestick can't be installed: its widget's type, ${builtIn}, is a built-in widget's`,
    });
    await widgets.install(await writePackageFile(widgetPackage()), 'candlestick.tgz');
    expect(await rejection(widgets.install(await writePackageFile(widgetPackage({ name: 'other' })), 'o.tgz'))).toMatchObject({
      code: Code.ALREADY_EXISTS, message: "other can't be installed: its widget's type, Candlestick, is @acme/candlestick's, which is installed",
    });
  });

  it('installs packages one at a time, so two installed at once never give the registry two widgets of one type', async () => {
    const { widgets } = setup();
    const files = await Promise.all([widgetPackage(), widgetPackage({ name: 'other' })].map((pkg) => writePackageFile(pkg)));
    const results = await Promise.allSettled(files.map((file, i) => widgets.install(file, `${i}.tgz`)));
    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
    expect((results[1] as PromiseRejectedResult).reason).toMatchObject({ code: Code.ALREADY_EXISTS });
    expect((await widgets.list()).map(({ record }) => record.name)).toEqual(['@acme/candlestick']);
  });

  it('lists a package whose file changed with why, and leaves it out of the catalogue', async () => {
    const { store, widgets } = setup();
    await widgets.install(await writePackageFile(widgetPackage()), 'candlestick.tgz');
    expect((await widgets.catalogEntries()).map((w) => w.subType)).toEqual(['Candlestick']);
    const key = widgetKey('@acme/candlestick');
    const { object } = await store.get(key.type, key.id);
    await store.save({ ...key, object: { ...object, sha256: '0'.repeat(64) } });

    const [listed] = await widgets.list();
    expect(listed).toEqual({ record: expect.objectContaining({ sha256: '0'.repeat(64) }), problem: expect.stringMatching(/isn't the package installed/) });
    expect(await widgets.catalogEntries()).toEqual([]);
  });

  it('removes a package, and says when one isn\'t installed', async () => {
    const { widgets } = setup();
    await widgets.install(await writePackageFile(widgetPackage()), 'candlestick.tgz');
    await widgets.remove('@acme/candlestick');
    expect(await widgets.list()).toEqual([]);
    expect(await rejection(widgets.remove('@acme/candlestick'))).toMatchObject({ code: Code.NOT_FOUND, message: "@acme/candlestick isn't installed" });
  });
});

describe('the Widgets methods', () => {
  function client(store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true })): Client {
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

  it('list and remove packages over the port', async () => {
    const store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
    const c = client(store);
    const installed = await new InstalledWidgets({ store }).install(await writePackageFile(widgetPackage()), 'registry.npmjs.org/@acme/candlestick');
    expect(((await c.unary(LIST_WIDGETS, {})) as ListWidgetsResponse).widgets).toEqual([installed]);
    await expect(c.unary(REMOVE_WIDGET, { name: '@acme/candlestick' })).resolves.toEqual({});
    expect(await c.unary(LIST_WIDGETS, {})).toEqual({ widgets: [] });
  });

  it("don't install a package file the user picks: a package comes only from a source, by its name", async () => {
    const c = client();
    await expect(c.unary('singleuser.Widgets/Install', { file: await writePackageFile(widgetPackage()), source: 'candlestick.tgz' }))
      .rejects.toMatchObject({ code: Code.UNIMPLEMENTED });
    expect(await c.unary(LIST_WIDGETS, {})).toEqual({ widgets: [] });
  });

  it('refuse a request without its fields', async () => {
    const c = client();
    await expect(c.unary(REMOVE_WIDGET, {})).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT });
  });
});
