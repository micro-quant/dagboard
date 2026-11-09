// The workspace's own widgets: a draft made into a package that passes manifestProblems(),
// every problem of one that can't be made, its script parsed and never run, the name and version an
// own widget keeps as it changes, the types it may not take, and the Widgets methods over the port.

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { createWidgets, widgetCatalog } from '@microquant/contracts/ai';
import { Client, Code, RpcError, serve } from '@microquant/contracts/rpc';
import {
  CREATE_WIDGET, GET_WIDGET, MAX_SCRIPT_BYTES, VALIDATE_WIDGET, writePackageFile, type CreateWidgetResponse, type InstalledWidget, type WidgetDraft,
} from '@microquant/contracts/widget-packages';
import { manifestProblems } from '@microquant/contracts/widgets';
import { afterEach, describe, expect, it } from 'vitest';
import { createRouter } from '../../src/router.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { InstalledWidgets } from '../../src/widgets/index.ts';
import { draftPackage, draftProblems, nextVersion, ownName, packageDraft, scriptProblems } from '../../src/widgets/created.ts';

const NOW = new Date('2026-10-21T05:00:00.000Z');

const SCRIPT = `function connect(render) {
  const port = window.__microquantWidgetPort;
  port.onmessage = ({ data }) => data.type === 'props' && render(data.props);
  port.postMessage({ type: 'ready', protocol: 1 });
  return { update: (outputs) => port.postMessage({ type: 'update', outputs }) };
}
connect(({ inputs }) => { document.body.textContent = JSON.stringify(inputs); });
`;

const draft = (changes: Partial<WidgetDraft> = {}): WidgetDraft => ({
  kind: 'visualization',
  type: 'Sales Bars',
  description: "A bar chart of a series' values.",
  inputs: [{ name: '', type: 'float', container: 'series' }],
  outputs: [],
  settings: [{ name: 'Color', type: 'color', container: 'scalar', value: '#3366cc' }],
  layout: { w: 8, h: 5 },
  script: SCRIPT,
  ...changes,
});

const open: (() => void)[] = [];
afterEach(() => open.splice(0).forEach((close) => close()));

function setup(): InstalledWidgets {
  const store = new ObjectStore({ indexedDB: new IDBFactory(), name: 'test', now: () => NOW, persist: async () => true });
  open.push(() => store.close());
  return new InstalledWidgets({ store, now: () => NOW });
}

async function rejection(promise: Promise<unknown>): Promise<RpcError> {
  const err = await promise.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(RpcError);
  return err as RpcError;
}

describe('a draft', () => {
  it("makes a package whose widget.json passes manifestProblems(), with the CSS setting the SDK applies", () => {
    const pkg = draftPackage(draft({ stylesheet: 'svg { width: 100%; }' }), { name: '@workspace/sales-bars', version: '1.0.0' });
    expect(manifestProblems(pkg.manifest)).toEqual([]);
    expect(pkg.manifest).toEqual({
      manifestVersion: 1,
      name: '@workspace/sales-bars',
      version: '1.0.0',
      license: 'UNLICENSED',
      repository: 'https://dagboard.ai',
      description: "A bar chart of a series' values.",
      script: 'widget.js',
      stylesheet: 'widget.css',
      widget: {
        kind: 'visualization',
        subType: 'Sales Bars',
        icon: 'tabler:chart-dots-3',
        inputs: [{ name: '', type: 'float', container: 'series' }],
        outputs: [],
        settings: [
          { name: 'Color', type: 'color', container: 'scalar', value: '#3366cc' },
          { name: 'CSS', type: 'css', container: 'scalar', info: { description: 'The CSS overrides to apply to the Viz Brick.' } },
        ],
        layout: { col: 0, row: 0, w: 8, h: 5 },
      },
    });
    expect(pkg).toMatchObject({ script: SCRIPT, stylesheet: 'svg { width: 100%; }' });
    // And gives the draft back, without the CSS setting
    expect(packageDraft(pkg)).toEqual(draft({ stylesheet: 'svg { width: 100%; }' }));
  });

  it("gives an input no layout, and a visualization the default one when it has none", () => {
    const input = draftPackage(draft({ kind: 'input', type: 'Count', layout: undefined }), { name: '@workspace/count', version: '1.0.0' });
    expect(manifestProblems(input.manifest)).toEqual([]);
    expect(input.manifest.widget).toMatchObject({ icon: 'tabler:forms' });
    expect(input.manifest.widget.layout).toBeUndefined();
    expect(draftPackage(draft({ layout: undefined }), { name: '@workspace/x', version: '1.0.0' }).manifest.widget.layout).toEqual({ col: 0, row: 0, w: 6, h: 4 });
  });

  it('that can\'t be made has every problem, each naming its argument', async () => {
    expect(await draftProblems(draft())).toEqual([]);
    expect(await draftProblems(draft({
      kind: 'input',
      type: ' Count',
      inputs: [{ name: 'a', type: 'colour', container: 'scalar' }, { name: 'a', type: 'float', container: 'scalar' }],
      script: 'connect(() => {',
    }))).toEqual([
      'type must be a name, without spaces at its ends',
      "layout must be null for an input, which takes its content's height",
      expect.stringMatching(/^inputs\[0\]\.type: /),
      'inputs: two are named "a", and each needs a name of its own',
      expect.stringMatching(/^script: it doesn't parse as one classic script: Unexpected token/),
    ]);
  });
});

describe("a widget's script", () => {
  it('is parsed as one classic script, and never run', async () => {
    expect(await scriptProblems(SCRIPT)).toEqual([]);
    expect(await scriptProblems('globalThis.ran = true;')).toEqual([]);
    expect((globalThis as { ran?: boolean }).ran).toBeUndefined();
    expect(await scriptProblems('  ')).toEqual(["script: it must be the widget's code, which starts with the SDK's connect()"]);
  });

  it("may not import a module, which the frame can't load", async () => {
    expect(await scriptProblems("import { connect } from '@microquant/widget-sdk';")).toEqual([
      expect.stringMatching(/^script: it doesn't parse as one classic script: /),
    ]);
    expect(await scriptProblems("const sdk = 1;\nimport('https://esm.sh/d3').then(() => {});")).toEqual([
      "script: line 2 imports a module with import(), which the frame can't load: bundle what it needs into the script",
    ]);
  });

  it('may have at most MAX_SCRIPT_BYTES, its libraries included', async () => {
    const big = `// ${'x'.repeat(MAX_SCRIPT_BYTES)}`;
    expect(await scriptProblems(big)).toEqual([
      `script: it has ${MAX_SCRIPT_BYTES + 3} bytes, more than the ${MAX_SCRIPT_BYTES} (1 MB) a widget's script may have, libraries included`,
    ]);
  });
});

describe("the Input and Viz Bricks instructions' code", () => {
  it("makes drafts that can be made: each example after the SDK's connect()", async () => {
    const blocks = [...createWidgets.instructions[0]!.markdown.join('\n').matchAll(/```(js|css)\n([\s\S]*?)```/g)].map(([, language, code]) => ({ language, code: code! }));
    expect(blocks.map(({ language }) => language)).toEqual(['js', 'js', 'css', 'js', 'css']);
    const [sdk, inputScript, inputCss, vizScript, vizCss] = blocks.map(({ code }) => code);
    expect(await draftProblems(draft({
      kind: 'input', type: 'Count', layout: undefined, inputs: [], outputs: [{ name: '', type: 'float', container: 'scalar' }],
      script: `${sdk}\n${inputScript}`, stylesheet: inputCss,
    }))).toEqual([]);
    expect(await draftProblems(draft({ inputs: [{ name: '', type: 'float', container: 'array' }], script: `${sdk}\n${vizScript}`, stylesheet: vizCss }))).toEqual([]);
  });
});

describe("an own widget's name and version", () => {
  it('are its type in the workspace scope, unless another package has the name, and 1.0.0, raised by each change', () => {
    expect(ownName('Sales Bars', new Set())).toBe('@workspace/sales-bars');
    expect(ownName('Sales Bars', new Set(['@workspace/sales-bars', '@workspace/sales-bars-2']))).toBe('@workspace/sales-bars-3');
    expect(ownName('£€', new Set())).toBe('@workspace/widget');
    expect(nextVersion('1.0.0')).toBe('1.0.1');
    expect(nextVersion('2.3.9-beta.1')).toBe('2.3.10');
    expect(nextVersion('next')).toBe('1.0.0');
  });
});

describe('own widgets installed', () => {
  it("are created as the workspace's own, listed in the catalogue, and changed in place by their type", async () => {
    const widgets = setup();
    const created = await widgets.create(draft());
    const record = {
      name: '@workspace/sales-bars', version: '1.0.0', sha256: expect.stringMatching(/^[0-9a-f]{64}$/), size: expect.any(Number),
      source: 'widgets/Sales Bars/', installed: NOW.toISOString(), own: true,
    };
    expect(created).toEqual({ widget: { record, pkg: draftPackage(draft(), { name: '@workspace/sales-bars', version: '1.0.0' }) }, changed: false });
    expect(manifestProblems(created.widget.pkg!.manifest)).toEqual([]);
    expect(await widgets.list()).toEqual([created.widget]);
    const [entry] = await widgets.catalogEntries();
    expect(entry).toMatchObject({ subType: 'Sales Bars', package: { name: '@workspace/sales-bars', own: true, description: "A bar chart of a series' values." } });

    const changed = await widgets.create(draft({ description: 'Bars.' }));
    expect(changed).toMatchObject({ widget: { record: { name: '@workspace/sales-bars', version: '1.0.1', own: true } }, changed: true });
    expect(await widgets.get('Sales Bars')).toEqual(changed.widget);
    expect(await widgets.list()).toHaveLength(1);
  });

  it("refuse a draft that can't be made, with its problems, and the type of a built-in widget or an outside package", async () => {
    const widgets = setup();
    expect(await rejection(widgets.create(draft({ script: 'connect(' })))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: expect.stringMatching(/^the widget can't be made: script: it doesn't parse as one classic script: /),
    });
    const builtIn = widgetCatalog[0]!.subType;
    expect(await rejection(widgets.create(draft({ type: builtIn })))).toMatchObject({
      code: Code.ALREADY_EXISTS, message: `the widget can't be made: ${JSON.stringify(builtIn)} is a built-in widget's type: give it another type`,
    });
    const outside = draftPackage(draft({ type: 'Candlestick' }), { name: '@acme/candlestick', version: '1.2.0' });
    await widgets.install(await writePackageFile({ ...outside, manifest: { ...outside.manifest, license: 'MIT' } }), 'candlestick.tgz');
    expect(await widgets.problems(draft({ type: 'Candlestick' }))).toEqual([
      'type: "Candlestick" is the type of @acme/candlestick, installed from candlestick.tgz: give the widget another type',
    ]);
    expect(await rejection(widgets.create(draft({ type: 'Candlestick' })))).toMatchObject({ code: Code.ALREADY_EXISTS });
    expect((await widgets.list()).map(({ record }) => record.name)).toEqual(['@acme/candlestick']);
    expect(await rejection(widgets.get('Sales Bars'))).toMatchObject({ code: Code.NOT_FOUND });
  });

  it('made at once are made one after another: each change gets its own version, and two types never share a name', async () => {
    const widgets = setup();
    const made = await Promise.all(['One.', 'Two.', 'Three.'].map((description) => widgets.create(draft({ description }))));
    expect(made.map(({ widget }) => widget.record.version)).toEqual(['1.0.0', '1.0.1', '1.0.2']);
    expect(made.map(({ changed }) => changed)).toEqual([false, true, true]);
    expect(await widgets.get('Sales Bars')).toEqual(made[2]!.widget);

    const both = await Promise.all([widgets.create(draft({ type: 'Price Line' })), widgets.create(draft({ type: 'Price-Line' }))]);
    expect(both.map(({ widget }) => widget.record.name)).toEqual(['@workspace/price-line', '@workspace/price-line-2']);
    expect((await widgets.list()).map(({ pkg }) => pkg?.manifest.widget.subType)).toEqual(['Price Line', 'Price-Line', 'Sales Bars']);
  });

  it("take a name of their own beside an outside package's", async () => {
    const widgets = setup();
    const outside = draftPackage(draft({ type: 'Other' }), { name: '@workspace/sales-bars', version: '3.0.0' });
    await widgets.install(await writePackageFile(outside), 'other.tgz');
    expect((await widgets.create(draft())).widget.record).toMatchObject({ name: '@workspace/sales-bars-2', version: '1.0.0' });
  });
});

describe('the Widgets methods for own widgets', () => {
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

  it('create, validate and get an own widget over the port', async () => {
    const c = client();
    expect(await c.unary(VALIDATE_WIDGET, draft({ script: '' }))).toEqual({ problems: ["script: it must be the widget's code, which starts with the SDK's connect()"] });
    expect(await c.unary(VALIDATE_WIDGET, draft())).toEqual({ problems: [] });
    const { widget } = (await c.unary(CREATE_WIDGET, draft())) as CreateWidgetResponse;
    expect(widget.record).toMatchObject({ name: '@workspace/sales-bars', own: true });
    expect((await c.unary(GET_WIDGET, { type: 'Sales Bars' })) as InstalledWidget).toEqual(widget);
  });

  it('refuse a request without its fields', async () => {
    const c = client();
    await expect(c.unary(CREATE_WIDGET, { ...draft(), kind: 'chart' })).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT, message: expect.stringMatching(/^a widget draft must be/) });
    await expect(c.unary(VALIDATE_WIDGET, { ...draft(), inputs: 'none' })).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(c.unary(GET_WIDGET, {})).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT, message: "type must be an installed widget's type" });
  });
});
