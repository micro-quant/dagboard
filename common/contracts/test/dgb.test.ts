import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { equals, fromJson } from '@bufbuild/protobuf';
import { type DagboardJson, DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { describe, expect, it } from 'vitest';
import {
  type BrickIds,
  defaultLibraryBrickIds,
  DGB_FORMAT,
  DgbError,
  type DgbFile,
  dgbSchema,
  gitBrickIds,
  gitReference,
  gitReferenceText,
  isRelativeReference,
  libraryBrickIds,
  libraryReference,
  lockedBrickIds,
  packagesBrickIds,
  publishedReference,
  readDgb,
  singleUserBrickIds,
  writeDgb,
} from '../src/dgb.ts';
import { supportedKeywords } from '../src/json-schema.ts';
import { isCommit } from '../src/sources.ts';
import { dgbSchema as generatedSchema } from './dgb-schema.ts';

// The schema is generated from the shared protos: npm run build:dgb-schema writes it (UPDATE=1).
const UPDATE = process.env.UPDATE === '1';
const schemaPath = fileURLToPath(new URL('../dgb/dgb.schema.json', import.meta.url));

const root = fileURLToPath(new URL('../../../', import.meta.url));
// A sample of the default library, which names its bricks by their module path from the library's
// root, as its file holds it. The samples' own tests check every sample this way.
const samplesDir = fileURLToPath(new URL('fixtures/', import.meta.url));
// mq-init's fixtures that both editions share (common/conformance/README.md)
const fixtureDir = `${root}common/conformance/fixtures/`;
const losslessDir = `${root}common/client/model/src/dashboards/utils/converters/dashboard-converter/mocks/lossless/`;

const su = singleUserBrickIds(['brickutils', 'examples']);
const library = defaultLibraryBrickIds(['brickutils', 'examples', 'rexamples']);
// mq-init's org runs the libraries in its shared bucket's environments
const mu = libraryBrickIds({ brickutils: 'test.shared/brickutils', examples: 'test.shared/examples' });

// Commits' full hashes, SHA-1's and SHA-256's
const SHA = '3f2a9c1e5b7d4a6f8e0c2b4d6a8f0e1c3b5d7f9a';
const SHA256 = `${SHA}012345678901234567890123`;

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const files = (dir: string, suffix: string) =>
  existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith(suffix)).sort() : [];

// A single-user sample, and the model's dagboards that keep parts the app doesn't edit, in the
// single-user app's ids. Where a folder is missing, as in a sync of this package on its own, its
// cases are skipped.
const singleUser: [string, DgbFile][] = [
  ...files(samplesDir, '.dgb').map((file): [string, DgbFile] => {
    const { unresolved, ...read } = readDgb(readFileSync(samplesDir + file), library);
    expect(unresolved).toEqual([]);
    return [`sample ${file}`, { ...read, tags: ['sample'] }];
  }),
  ...files(losslessDir, '.json').map((file): [string, DgbFile] => [
    `model's ${file}`,
    { title: file.replace(/\.json$/, ''), dagboard: json(losslessDir + file) },
  ]),
];

// The shared fixtures that store a dagboard, with its id and search metadata, in multi-user's ids.
const multiUser: [string, DgbFile][] = files(fixtureDir, '.req.mq.object_store.SimpleObjectStore.PutObject.json')
  .map((file) => ({ file, request: json(fixtureDir + file) }))
  .filter(({ request }) => request.object?.['@type'] === 'mq.dagboard.Dagboard')
  .map(({ file, request }) => {
    const dagboard = { ...request.object };
    delete dagboard['@type'];
    const metadata = request.searchMetadata ?? request.search_metadata ?? {};
    const single = metadata.singleValue ?? metadata.single_value ?? {};
    const multi = metadata.multiValue ?? metadata.multi_value ?? {};
    return [
      `fixture ${file.split('.', 1)[0]}`,
      { title: request.objectId, description: single.description, icon: single.icon, tags: multi.tags?.items, dagboard },
    ];
  });

/** The lines where two texts differ, without their indents, when they have as many lines. */
function changedLines(a: string, b: string): string[] {
  const left = a.split('\n');
  const right = b.split('\n');
  expect(right.length).toBe(left.length);
  return left.flatMap((line, i) => (line === right[i] ? [] : [`${line.trim()} -> ${right[i]!.trim()}`]));
}

const message = (dagboard: DagboardJson) => fromJson(DagboardSchema, dagboard, { ignoreUnknownFields: true });

function thrown(f: () => unknown): DgbError {
  try {
    f();
  } catch (err) {
    expect(err).toBeInstanceOf(DgbError);
    return err as DgbError;
  }
  throw new Error('nothing was thrown');
}

describe('the dgb/1 schema', () => {
  it('is generated from the shared protos', () => {
    const generated = `${JSON.stringify(generatedSchema(), null, 2)}\n`;
    if (UPDATE) writeFileSync(schemaPath, generated);
    expect(readFileSync(schemaPath, 'utf8')).toBe(generated);
  });

  it('uses only the keywords the validator supports', () => {
    const used = new Set<string>();
    const walk = (schema: unknown, isSchema = true): void => {
      if (Array.isArray(schema)) return schema.forEach((sub) => walk(sub));
      if (typeof schema !== 'object' || schema === null) return;
      for (const [key, sub] of Object.entries(schema)) {
        if (isSchema) used.add(key);
        if (key === 'properties' || key === '$defs') Object.values(sub as object).forEach((s) => walk(s));
        else if (['items', 'additionalProperties', 'not', 'anyOf', 'allOf', 'oneOf'].includes(key)) walk(sub);
      }
    };
    walk(dgbSchema);
    expect([...used].filter((k) => !supportedKeywords.includes(k))).toEqual([]);
  });

  it('closes every message but the free-form ones', () => {
    const defs = (dgbSchema as { $defs: Record<string, Record<string, unknown>> }).$defs;
    const open = Object.entries(defs)
      .filter(([, def]) => def.type === 'object' && def.additionalProperties !== false)
      .map(([name]) => name);
    expect(open).toEqual(['google.protobuf.Struct']);
    expect(dgbSchema).toMatchObject({ additionalProperties: false, required: ['format', 'title', 'dagboard'] });
  });
});

describe('dagboard files', () => {
  it('has dagboards to write', () => {
    expect(singleUser.length).toBeGreaterThanOrEqual(4);
    expect(multiUser.length).toBeGreaterThan(10);
  });

  const cases: [string, DgbFile, BrickIds][] = [
    ...singleUser.map(([name, file]): [string, DgbFile, BrickIds] => [name, file, su]),
    ...multiUser.map(([name, file]): [string, DgbFile, BrickIds] => [name, file, mu]),
  ];

  it.each(cases)('round-trips %s byte for byte, with nothing lost', (name, file, ids) => {
    const text = writeDgb(file, ids);
    const read = readDgb(text, ids);
    expect(writeDgb(read, ids)).toBe(text);
    expect(equals(DagboardSchema, message(read.dagboard), message(file.dagboard))).toBe(true);
    // Fixture 62 names a brick in the user's own bucket, which no library has
    expect(read.unresolved).toEqual(name === 'fixture 62' ? ['_private/myfunc'] : []);
    expect(read.title).toBe(file.title);
    expect(text.endsWith('}\n')).toBe(true);
  });

  it('writes keys sorted, with two-space indents, a final newline and no default values', () => {
    const dagboard: DagboardJson = {
      dag: {
        nodes: {
          '2': { function: { functionId: '_root.lib/examples/math.sqrt', timeoutMilliseconds: 0, inputs: [] } },
          '10': { widget: { outputs: [{ name: '', spec: { dataType: { scalar: 'FLOAT' } } }] } },
        },
        arcs: [{ source: { nodeId: 10, slotKey: '' }, target: { nodeId: 2, slotKey: 'x' } }],
      },
      tabs: [{ name: 'Main', description: '' }],
    };
    expect(writeDgb({ title: 'Roots', description: '', tags: [], dagboard }, su)).toBe(`{
  "dagboard": {
    "dag": {
      "arcs": [
        {
          "source": {
            "nodeId": 10
          },
          "target": {
            "nodeId": 2,
            "slotKey": "x"
          }
        }
      ],
      "nodes": {
        "10": {
          "widget": {
            "outputs": [
              {
                "spec": {
                  "dataType": {
                    "scalar": "FLOAT"
                  }
                }
              }
            ]
          }
        },
        "2": {
          "function": {
            "functionId": "examples/math.sqrt"
          }
        }
      }
    },
    "tabs": [
      {
        "name": "Main"
      }
    ]
  },
  "format": "${DGB_FORMAT}",
  "title": "Roots"
}
`);
  });

  it("reads a sample of the default library as its file holds it, byte for byte", () => {
    for (const file of files(samplesDir, '.dgb')) {
      const text = readFileSync(samplesDir + file, 'utf8');
      expect(writeDgb(readDgb(text, library), library), file).toBe(text);
    }
  });

  it('gives a one-line diff for a change of one input', () => {
    const [, sample] = singleUser.find(([name]) => name === 'sample CO2 at Mauna Loa.dgb') ?? [];
    if (sample === undefined) return;
    const before = writeDgb(sample, su);
    const changed = structuredClone(sample);
    const csv = changed.dagboard.dag!.nodes!['2']!.function!.inputs![0]!.spec!.fixture!;
    csv.scalar!.string = 'co2_mauna_loa_weekly.csv';
    expect(changedLines(before, writeDgb(changed, su))).toEqual([
      '"string": "co2_mauna_loa_monthly.csv" -> "string": "co2_mauna_loa_weekly.csv"',
    ]);

    // The months the change is over, the input widget's default value
    const months = structuredClone(sample);
    months.dagboard.defaultValues![1]!.items![0]!.value!.scalar!.int = '24';
    expect(changedLines(before, writeDgb(months, su))).toEqual(['"int": "12" -> "int": "24"']);
  });

  it('refuses unknown fields', () => {
    const text = writeDgb({ title: 'Roots', dagboard: { dag: { nodes: { '1': { function: { functionId: 'examples/math.sqrt' } } } } } }, su);
    const changed = (change: (file: DgbFile) => void) => {
      const file = JSON.parse(text) as DgbFile;
      change(file);
      return JSON.stringify(file);
    };
    const add = (object: object, key: string, value: unknown) => ((object as Record<string, unknown>)[key] = value);
    const refused = (file: string) => thrown(() => readDgb(file, su));

    expect(refused(changed((f) => add(f, 'author', 'me'))).message).toContain("/author: Isn't a known property");
    expect(refused(changed((f) => add(f.dagboard, 'name', 'Roots'))).message).toContain(
      "/dagboard/name: Isn't a known property",
    );
    expect(refused(changed((f) => add(f.dagboard.dag!.nodes![1]!.function!, 'docs', 'x'))).message).toContain(
      "/dagboard/dag/nodes/1/function/docs: Isn't a known property",
    );
    const value = changed((f) => {
      f.dagboard.defaultValues = { 1: { items: [{ value: { scalar: { string: 'x', bool: true } } }] } };
    });
    expect(refused(value).message).toContain('/dagboard/defaultValues/1/items/0/value/scalar: Must set at most one of');
    expect(refused(value).reason).toBe('invalid');
    // A map's keys are checked by protobuf's reading of the dagboard
    expect(refused(changed((f) => add(f.dagboard.dag!, 'nodes', { one: {} }))).reason).toBe('invalid');
  });

  it('refuses a newer format, and a file that is not a dagboard', () => {
    const newer = thrown(() => readDgb('{"format": "dgb/2", "title": "Roots", "dagboard": {}, "sheets": []}', su));
    expect(newer.reason).toBe('newer');
    expect(newer.message).toBe(
      'the dagboard is in format dgb/2, which is newer than dgb/1, the one this app reads: update the app to open it',
    );
    for (const text of ['{"title": "Roots", "dagboard": {}}', '{"format": "dgb/one"}', '[]']) {
      expect(thrown(() => readDgb(text, su)).message).toBe('the file isn\'t a dagboard: it has no "format": "dgb/1"');
    }
    expect(thrown(() => readDgb('{"format"', su)).message).toMatch(/^the file isn't JSON: /);
    expect(thrown(() => readDgb(new Uint8Array([0xff]), su)).message).toMatch(/^the file isn't JSON: /);
    expect(thrown(() => readDgb('{"format": "dgb/1", "dagboard": {}}', su)).message).toContain(
      '/: Must have the property "title"',
    );
    expect(thrown(() => writeDgb({ title: '', dagboard: {} }, su)).message).toContain('/title: Must be at least 1 character');
  });

  it('reads bytes, with or without a byte order mark', () => {
    const text = writeDgb({ title: 'Roots', icon: 'tabler:math', dagboard: {} }, su);
    const bytes = new TextEncoder().encode(`\uFEFF${text}`);
    expect(readDgb(bytes, su)).toEqual({ title: 'Roots', icon: 'tabler:math', dagboard: {}, unresolved: [] });
    expect(readDgb(`\uFEFF${text}`, su).title).toBe('Roots');
  });

  it('leaves out the fields the protos no longer have', () => {
    const [, fixture] = multiUser.find(([name]) => name === 'fixture 48') ?? [];
    if (fixture === undefined) return;
    expect(JSON.stringify(fixture.dagboard)).toContain('"alias"');
    expect(writeDgb(fixture, mu)).not.toContain('"alias"');
  });

  it("leaves out a date picker's default value when it uses the current date, and reads it as today's date", () => {
    const picker = (id: number, current: boolean) => ({
      widget: { id, widgetSubtype: 'Date Picker', jsonSettings: { 'Use Current Date': current } },
    });
    const day = (timestamp: string) => ({ items: [{ value: { scalar: { timestamp } } }] });
    const dagboard: DagboardJson = {
      inputPanel: { inputWidgets: [picker(1, true)] },
      tabs: [{ outputPanels: [{ inputPanel: { inputWidgets: [picker(2, false)] } }] }],
      modals: [{ visualizationWidgets: [{ inputPanel: { inputWidgets: [picker(3, true)] } }] }],
      defaultValues: { '1': day('2024-10-17T14:07:27Z'), '2': day('2024-10-17T14:07:27Z'), '3': day('2025-01-02T00:00:00Z') },
    };
    const text = writeDgb({ title: 'Dates', dagboard }, su);
    expect(JSON.parse(text).dagboard.defaultValues).toEqual({ '2': day('2024-10-17T14:07:27Z') });
    const now = new Date('2026-10-20T08:30:00Z');
    expect(readDgb(text, su, { now }).dagboard.defaultValues).toEqual({
      '1': day('2026-10-20T00:00:00Z'),
      '2': day('2024-10-17T14:07:27Z'),
      '3': day('2026-10-20T00:00:00Z'),
    });
    expect(writeDgb(readDgb(text, su), su)).toBe(text);
  });

  it("reads a date picker that uses the current date as today in the device's time zone", () => {
    const text = writeDgb({
      title: 'Today',
      dagboard: { inputPanel: { inputWidgets: [{ widget: { id: 1, widgetSubtype: 'Date Picker', jsonSettings: { 'Use Current Date': true } } }] } },
    }, su);
    const zone = process.env.TZ;
    try {
      for (const [timeZone, now, today] of [
        ['Asia/Tokyo', '2026-11-01T23:30:00Z', '2026-11-02T00:00:00Z'],
        ['America/New_York', '2026-11-02T02:30:00Z', '2026-11-01T00:00:00Z'],
        ['UTC', '2026-11-02T02:30:00Z', '2026-11-02T00:00:00Z'],
      ]) {
        process.env.TZ = timeZone;
        expect(readDgb(text, su, { now: new Date(now!) }).dagboard.defaultValues, timeZone).toEqual({
          '1': { items: [{ value: { scalar: { timestamp: today } } }] },
        });
      }
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });
});

describe('brick references', () => {
  it("are a library's brick, with one / and no . in the library, or else a full id", () => {
    expect(libraryReference('examples/math.sqrt')).toEqual({ library: 'examples', path: 'math.sqrt' });
    expect(libraryReference('workspace/my brick')).toEqual({ library: 'workspace', path: 'my brick' });
    for (const ref of ['_root.lib/examples/math.sqrt', 'acme.team/my_brick', 'test.akeo.utils.ticker_splitter', 'a/b/c', '/x', 'x/']) {
      expect(libraryReference(ref)).toBeUndefined();
    }
  });

  it("map the single-user app's ids both ways, with the workspace's own bricks relative", () => {
    expect(su.reference('_root.lib/examples/math.sqrt')).toBe('examples/math.sqrt');
    expect(su.reference('_private/my_brick')).toBe('my_brick');
    expect(su.reference('_private/stats.ols')).toBe('stats.ols');
    expect(su.reference('acme.team/env/stats.ols')).toBe('acme.team/env/stats.ols');
    expect(su.reference('_root.lib/other/x.y')).toBe('_root.lib/other/x.y');
    expect(su.id('examples/math.sqrt')).toBe('_root.lib/examples/math.sqrt');
    expect(su.id('my_brick')).toBe('_private/my_brick');
    expect(su.id('acme.team/env/stats.ols')).toBe('acme.team/env/stats.ols');
    expect(su.id('other/x.y')).toBeUndefined();
    // As files written before relative references name them
    expect(su.id('workspace/my_brick')).toBe('_private/my_brick');

    const named = singleUserBrickIds(['examples'], 'research');
    expect(named.reference('_private/my_brick')).toBe('my_brick');
    expect(named.id('my_brick')).toBe('_private/my_brick');
    expect(named.id('research/my_brick')).toBe('_private/my_brick');
    expect(named.id('workspace/my_brick')).toBeUndefined();
  });

  it("are relative for a source's own bricks, and full ids where the edition gives a dagboard no source", () => {
    expect(isRelativeReference('stats.ols')).toBe(true);
    for (const ref of ['', 'examples/math.sqrt', '_private/x']) {
      expect(isRelativeReference(ref)).toBe(false);
    }
    const own = libraryBrickIds({ examples: '_root.lib/examples' }, { prefix: 'rates', library: 'fx' });
    expect(own.reference('rates/fx.convert')).toBe('fx.convert');
    expect(own.reference('_root.lib/examples/math.sqrt')).toBe('examples/math.sqrt');
    expect(own.id('fx.convert')).toBe('rates/fx.convert');
    expect(own.id('fx/fx.convert')).toBe('rates/fx.convert');
    expect(mu.id('test.akeo.utils.ticker_splitter')).toBe('test.akeo.utils.ticker_splitter');
    expect(() => libraryBrickIds({}, { prefix: 'rates/' })).toThrow("isn't a brick id prefix");
  });

  it("are module paths from the root for a source that holds several libraries' packages, as the default library's samples", () => {
    expect(library.reference('_root.lib/examples/stats.ols')).toBe('examples.stats.ols');
    expect(library.reference('_root.lib/brickutils/series.filter')).toBe('brickutils.series.filter');
    expect(library.reference('_private/my_brick')).toBe('_private/my_brick');
    expect(library.id('examples.stats.ols')).toBe('_root.lib/examples/stats.ols');
    expect(library.id('brickutils.series.filter')).toBe('_root.lib/brickutils/series.filter');
    // Only the source's own bricks
    for (const ref of ['other.stats.ols', 'examples', 'examples.', '.stats', 'examples/stats.ols', '_root.lib/examples/stats.ols', 'github.com/acme/rates@v1/fx.convert']) {
      expect(library.id(ref), ref).toBeUndefined();
    }
    const nested = packagesBrickIds({ rates: 'acme.lib/rates', fx: 'acme.lib/rates/fx' });
    expect(nested.reference('acme.lib/rates/fx/convert')).toBe('fx.convert');
    expect(nested.reference('acme.lib/rates/fx.convert')).toBe('rates.fx.convert');
    expect(() => packagesBrickIds({ 'my-lib': 'acme.team/env' })).toThrow("can't name a package");
    expect(() => packagesBrickIds({ rates: 'acme.team/' })).toThrow("isn't a brick id prefix");
  });

  it("read a published source's <uri>@<version>/<module.path>, which only a commit resolves", () => {
    expect(publishedReference('github.com/acme/rates@v1.2.0/fx.convert')).toEqual({ uri: 'github.com/acme/rates', version: 'v1.2.0', path: 'fx.convert' });
    expect(publishedReference('gitlab.com/acme/team/rates@3f2a/fx.convert')).toEqual({ uri: 'gitlab.com/acme/team/rates', version: '3f2a', path: 'fx.convert' });
    for (const ref of ['github.com/acme@v1/fx.convert', 'github.com/acme/rates/fx.convert', 'examples/math.sqrt', 'fx.convert', 'example.com/a/b@v1/x']) {
      expect(publishedReference(ref)).toBeUndefined();
    }
    for (const ref of ['github.com/acme/rates@v1.2.0/fx.convert', `github.com/acme/rates@${SHA}/fx.convert`]) {
      expect(su.id(ref), ref).toBeUndefined();
      expect(mu.id(ref), ref).toBeUndefined();
    }
  });

  it("name a git library's brick by its repo, pinned to a commit's full hash, and its module path", () => {
    const ref = `github.com/acme/rates@${SHA}/fx.convert`;
    expect(gitReference(ref)).toEqual({ repo: 'github.com/acme/rates', commit: SHA, path: 'fx.convert' });
    expect(gitReference(`gitlab.com/acme/team/rates@${SHA256}/rates.fx.convert`)).toEqual({ repo: 'gitlab.com/acme/team/rates', commit: SHA256, path: 'rates.fx.convert' });
    expect(gitReferenceText({ repo: 'github.com/acme/rates', commit: SHA, path: 'fx.convert' })).toBe(ref);
    expect(isCommit(SHA)).toBe(true);
    expect(isCommit(SHA256)).toBe(true);
    // A tag, a branch or a short hash can move, or name another commit later
    for (const version of ['v1.2.0', 'main', SHA.slice(0, 7), SHA.toUpperCase(), `${SHA}0`]) {
      expect(isCommit(version), version).toBe(false);
      expect(gitReference(`github.com/acme/rates@${version}/fx.convert`), version).toBeUndefined();
      expect(() => gitReferenceText({ repo: 'github.com/acme/rates', commit: version, path: 'fx.convert' }), version).toThrow(DgbError);
    }
    expect(() => gitReferenceText({ repo: 'example.com/acme/rates', commit: SHA, path: 'fx.convert' })).toThrow("can't name a git library's brick");
    expect(() => gitReferenceText({ repo: 'github.com/acme/rates', commit: SHA, path: 'fx/convert' })).toThrow("can't name a git library's brick");
  });

  it("map single-user's git sources at their commits both ways, and every other reference as before", () => {
    const git = gitBrickIds(su, { 'github.com/acme/rates': SHA, 'gitlab.com/acme/team/rates': SHA256 });
    expect(git.reference('github.com/acme/rates/fx.convert')).toBe(`github.com/acme/rates@${SHA}/fx.convert`);
    expect(git.reference('gitlab.com/acme/team/rates/fx.convert')).toBe(`gitlab.com/acme/team/rates@${SHA256}/fx.convert`);
    expect(git.id(`github.com/acme/rates@${SHA}/fx.convert`)).toBe('github.com/acme/rates/fx.convert');
    // Both hosts read a repo's path in any case
    expect(git.id(`github.com/Acme/Rates@${SHA}/fx.convert`)).toBe('github.com/acme/rates/fx.convert');
    // Another commit, or a repo the app doesn't have, resolves to nothing
    expect(git.id(`github.com/acme/rates@${SHA256}/fx.convert`)).toBeUndefined();
    expect(git.id(`github.com/acme/other@${SHA}/fx.convert`)).toBeUndefined();
    expect(git.id('github.com/acme/rates@v1.2.0/fx.convert')).toBeUndefined();
    // Relative and library references, as su has them
    for (const id of ['_private/my_brick', '_root.lib/examples/math.sqrt', 'acme.team/env/stats.ols', 'github.com/acme/rates/fx/convert']) {
      expect(git.reference(id), id).toBe(su.reference(id));
    }
    for (const ref of ['my_brick', 'examples/math.sqrt', 'workspace/my_brick', 'other/x.y', 'acme.team/env/stats.ols']) {
      expect(git.id(ref), ref).toBe(su.id(ref));
    }
    expect(() => gitBrickIds(su, { 'github.com/Acme/rates': SHA })).toThrow('in lower case');
    expect(() => gitBrickIds(su, { 'example.com/acme/rates': SHA })).toThrow("isn't a repo's on GitHub or GitLab");
    expect(() => gitBrickIds(su, { 'github.com/acme/rates': 'v1.2.0' })).toThrow("isn't a commit's full hash");
  });

  it("write a git library's brick as its pinned reference and read it back unchanged, and refuse any other version", () => {
    const git = gitBrickIds(su, { 'github.com/acme/rates': SHA });
    const dagboard: DagboardJson = {
      dag: {
        nodes: {
          '1': { function: { functionId: 'github.com/acme/rates/fx.convert' } },
          '2': { function: { functionId: '_private/my_brick' } },
          '3': { function: { functionId: '_root.lib/examples/math.sqrt' } },
        },
      },
    };
    const text = writeDgb({ title: 'Rates', dagboard }, git);
    expect(JSON.parse(text).dagboard.dag.nodes['1'].function.functionId).toBe(`github.com/acme/rates@${SHA}/fx.convert`);
    expect(JSON.parse(text).dagboard.dag.nodes['2'].function.functionId).toBe('my_brick');
    expect(JSON.parse(text).dagboard.dag.nodes['3'].function.functionId).toBe('examples/math.sqrt');
    const read = readDgb(text, git);
    expect(read.unresolved).toEqual([]);
    expect(read.dagboard.dag?.nodes?.['1']?.function?.functionId).toBe('github.com/acme/rates/fx.convert');
    expect(writeDgb(read, git)).toBe(text);

    // Read where the source is at another commit, or isn't there, the reference is kept
    for (const ids of [gitBrickIds(su, { 'github.com/acme/rates': SHA256 }), su]) {
      const elsewhere = readDgb(text, ids);
      expect(elsewhere.unresolved).toEqual([`github.com/acme/rates@${SHA}/fx.convert`]);
      expect(writeDgb(elsewhere, ids)).toBe(text);
    }

    // A tag or a short hash is unresolved when read, and refused when written
    for (const version of ['v1.2.0', SHA.slice(0, 7)]) {
      const tagged = text.replace(SHA, version);
      const unpinned = readDgb(tagged, git);
      expect(unpinned.unresolved).toEqual([`github.com/acme/rates@${version}/fx.convert`]);
      expect(() => writeDgb(unpinned, git)).toThrow("isn't a commit's full hash");
    }
  });

  it("name a git library's brick by its library at the lock's commit, and by its pinned reference at another, and read both", () => {
    const locked = lockedBrickIds(su, [{ repo: 'github.com/acme/rates', commit: SHA, library: 'rates' }, { repo: 'github.com/acme/rates', commit: SHA256 }]);
    expect(locked.reference(`github.com/acme/rates@${SHA}/fx.convert`)).toBe('rates/fx.convert');
    expect(locked.reference(`github.com/Acme/Rates@${SHA}/fx.convert`)).toBe('rates/fx.convert');
    expect(locked.reference(`github.com/acme/rates@${SHA256}/fx.convert`)).toBe(`github.com/acme/rates@${SHA256}/fx.convert`);
    expect(locked.id('rates/fx.convert')).toBe(`github.com/acme/rates@${SHA}/fx.convert`);
    expect(locked.id('rates/fx/convert')).toBe(su.id('rates/fx/convert'));
    // The other references, as su has them
    for (const id of ['_private/my_brick', '_root.lib/examples/math.sqrt', `github.com/acme/other@${SHA}/fx.convert`]) {
      expect(locked.reference(id), id).toBe(su.reference(id));
    }
    for (const ref of ['my_brick', 'examples/math.sqrt', 'other/x.y', `github.com/acme/rates@${SHA}/fx.convert`]) {
      expect(locked.id(ref), ref).toBe(su.id(ref));
    }

    const dagboard: DagboardJson = {
      dag: {
        nodes: {
          '1': { function: { functionId: `github.com/acme/rates@${SHA}/fx.convert` } },
          '2': { function: { functionId: `github.com/acme/rates@${SHA256}/fx.convert` } },
          '3': { function: { functionId: '_root.lib/examples/math.sqrt' } },
        },
      },
    };
    const text = writeDgb({ title: 'Rates', dagboard }, locked);
    const nodes = JSON.parse(text).dagboard.dag.nodes;
    expect([nodes['1'].function.functionId, nodes['2'].function.functionId, nodes['3'].function.functionId])
      .toEqual(['rates/fx.convert', `github.com/acme/rates@${SHA256}/fx.convert`, 'examples/math.sqrt']);
    // The pinned reference is kept as the brick's id, as su keeps it
    const read = readDgb(text, locked);
    expect(read.unresolved).toEqual([`github.com/acme/rates@${SHA256}/fx.convert`]);
    expect(read.dagboard).toEqual(readDgb(writeDgb({ title: 'Rates', dagboard }, su), su).dagboard);
    expect(writeDgb(read, locked)).toBe(text);
    // Without the lock, the library's reference names a library the app doesn't have
    expect(readDgb(text, su).unresolved).toEqual([`github.com/acme/rates@${SHA256}/fx.convert`, 'rates/fx.convert']);
  });

  it("map multi-user's ids both ways, and keep any other full id", () => {
    expect(mu.reference('test.shared/examples/math.sqrt')).toBe('examples/math.sqrt');
    expect(mu.reference('test.akeo/env/stats.cpi')).toBe('test.akeo/env/stats.cpi');
    expect(mu.reference('test.akeo/stats.cpi')).toBe('test.akeo/stats.cpi');
    expect(mu.id('examples/math.sqrt')).toBe('test.shared/examples/math.sqrt');
    expect(mu.id('test.akeo/env/stats.cpi')).toBe('test.akeo/env/stats.cpi');
    expect(mu.id('workspace/my_brick')).toBeUndefined();
    expect(() => libraryBrickIds({ 'my.lib': 'acme.team/env' })).toThrow("can't name a library");
  });

  it("carry a dagboard from one edition's ids to the other's", () => {
    for (const [, file] of multiUser) {
      const read = readDgb(writeDgb(file, mu), su);
      const ids = (dagboard: DagboardJson) =>
        Object.values(dagboard.dag?.nodes ?? {}).flatMap((node) => node.function?.functionId ?? []);
      // An older id with no /, such as test.akeo.utils.ticker_splitter, reads as a relative
      // reference there: a brick of the workspace, which doesn't have it
      expect(ids(read.dagboard)).toEqual(
        ids(file.dagboard).map((id) => (id.includes('/') ? id.replace(/^test\.shared\/(brickutils|examples)\//, '_root.lib/$1/') : `_private/${id}`)),
      );
    }
  });

  it('report a reference that resolves to nothing, and keep it', () => {
    const dagboard: DagboardJson = {
      dag: {
        nodes: {
          '1': { function: { functionId: 'mylib/stats.ols' } },
          '2': { function: { functionId: 'mylib/stats.ols' } },
          '3': { function: { functionId: 'examples/math.sqrt' } },
          '4': { function: { functionId: 'yourlib/a' } },
          '5': { function: { functionId: `github.com/acme/rates@${SHA}/fx.convert` } },
        },
      },
    };
    const text = writeDgb({ title: 'Mixed', dagboard }, su);
    const read = readDgb(text, su);
    expect(read.unresolved).toEqual([`github.com/acme/rates@${SHA}/fx.convert`, 'mylib/stats.ols', 'yourlib/a']);
    expect(read.dagboard.dag?.nodes?.['1']?.function?.functionId).toBe('mylib/stats.ols');
    expect(read.dagboard.dag?.nodes?.['3']?.function?.functionId).toBe('_root.lib/examples/math.sqrt');
    expect(writeDgb(read, su)).toBe(text);
  });
});
