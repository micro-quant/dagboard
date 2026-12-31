// The samples as the app's build packs them, with no Python: the index matches the
// committed files, each dagboard's file names the library's bricks by relative reference,
// each bundle is small enough and imports into a workspace with its snapshot,
// every node a snapshot has is in its dagboard's DAG, each has a small picture of its first
// chart, and no id has a slash, which its dagboard's URL would take as a folder.
// Each round-trips in the app's own brick ids, and its id is a name the app saves a dagboard under.
// The answers recorded from web APIs are a sample's own, and any site may read them.
// Another copy of the library's samples, such as the app's default source of them, packs from
// its own index and dagboards, once its index is checked, with the snapshots recorded here.

import 'fake-indexeddb/auto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { equals, fromJson, type JsonValue } from '@bufbuild/protobuf';
import { dagboardNameProblem, IMPORT_BUNDLE } from '@microquant/contracts/bundles';
import { readDgb, singleUserBrickIds, writeDgb } from '@microquant/contracts/dgb';
import { dgbPath } from '@microquant/contracts/repo-layout';
import { DagResultsSchema } from '@microquant/contracts/shared/dag';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { readBundle } from '@microquant/monoserver/bundles';
import { readAnswers, RECORDING_ORIGIN } from '@microquant/monoserver/recorded-http';
import { createRouter } from '@microquant/monoserver/router';
import { ObjectStore } from '@microquant/monoserver/store';
import { releasedLibraries, releasedRLibraries } from '@microquant/pyodide-host/library';
import { afterEach, describe, expect, it } from 'vitest';
import { CATEGORIES, mixedSamples, parseSampleIndex, SAMPLE_TAG, SAMPLES, sampleSections, type SampleCategory } from '../src/index.ts';
import {
  answersFolder, bundleName, dagboardFile, dagboardText, FOLDER, LIBRARY_FOLDER, packFolder, packIndex, packSample, previewName, readDagboard, readJson,
  sampleBricks, samplePreview, snapshotFile,
} from '../src/pack.ts';

const KIB = 1024;
// The app's ids for the bricks of the default library's libraries, Python's and R's
const APP_BRICKS = singleUserBrickIds([...releasedLibraries(), ...releasedRLibraries()].map(({ name }) => name));
const files = (base: string, folder: string) => readdirSync(join(base, folder)).sort();
const context = { metadata: {}, signal: new AbortController().signal };

const stores: ObjectStore[] = [];
afterEach(() => stores.splice(0).forEach((store) => store.close()));

describe('the samples', () => {
  it("are listed by a copy of the library's index, byte for byte, which npm run pin writes", () => {
    expect(readFileSync(new URL('../src/index.json', import.meta.url), 'utf8')).toBe(readFileSync(join(LIBRARY_FOLDER, 'dagboards', 'index.json'), 'utf8'));
  });

  it("are in the library's index, each with its dagboard there and its snapshot here, and no other file", () => {
    expect(files(LIBRARY_FOLDER, 'dagboards')).toEqual(['README.md', 'index.json', ...SAMPLES.map(({ id }) => basename(dgbPath(id)))].sort());
    expect(files(FOLDER, 'snapshots')).toEqual(SAMPLES.map(({ file }) => `${file}.json`).sort());
    expect(new Set(SAMPLES.map(({ id }) => id)).size).toBe(SAMPLES.length);
    for (const sample of SAMPLES) {
      expect(sample.tags).toContain(SAMPLE_TAG);
      expect(sample.file).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(sample.line).not.toContain('\n');
      expect(Object.keys(sample).filter((key) => !['id', 'file', 'line', 'tags', 'credit', 'licence', 'featured', 'category', 'uses'].includes(key))).toEqual([]);
    }
  });

  it("have the answers web APIs gave their bricks, if any, each a success that any site may read, as a browser's request needs", () => {
    const names = new Set(SAMPLES.map(({ file }) => `${file}.json`));
    const answered = existsSync(answersFolder()) ? files(LIBRARY_FOLDER, 'answers') : [];
    expect(answered.filter((name) => !names.has(name))).toEqual([]);
    for (const [key, { status, headers }] of readAnswers(answersFolder())) {
      expect(key).toMatch(/^GET https:\/\//);
      expect(status, key).toBe(200);
      expect(['*', RECORDING_ORIGIN], key).toContain(headers['access-control-allow-origin']);
    }
  });

  it('are listed in the index the app serves, in order, with their bundles and pictures', () => {
    const { samples } = JSON.parse(new TextDecoder().decode(packIndex())) as { samples: { id: string; bundle: string; preview: string; chart: string }[] };
    expect(samples.map(({ id, bundle, preview }) => ({ id, bundle, preview })))
      .toEqual(SAMPLES.map((sample) => ({ id: sample.id, bundle: bundleName(sample), preview: previewName(sample) })));
    expect(samples.map(({ chart }) => chart)).toEqual(['candles', 'rings', 'lines', 'heatmap', 'lines', 'lines', 'lines', 'lines', 'lines', 'lines', 'lines', 'lines', 'lines', 'lines', 'lines', 'lines', 'points', 'points', 'points', 'lines', 'lines', 'points', 'points', 'lines', 'heatmap', 'lines', 'lines', 'lines', 'points', 'lines', 'points', 'points', 'bars', 'lines',
      'points', 'points']);
  });

  it("rank the welcome's row with their featured places, 1 to 4, each once, which the index gives", () => {
    const featured = SAMPLES.filter((sample) => sample.featured !== undefined);
    expect(featured.map(({ featured: place }) => place).sort()).toEqual([1, 2, 3, 4]);
    const { samples } = JSON.parse(new TextDecoder().decode(packIndex())) as { samples: { id: string; featured?: number }[] };
    expect(samples.map(({ id, featured: place }) => [id, place])).toEqual(SAMPLES.map(({ id, featured: place }) => [id, place]));
  });

  it('have a category each, which the index gives, and the gallery opens on one that isn\'t Finance', () => {
    expect(CATEGORIES[0]).not.toBe('Finance');
    for (const sample of SAMPLES) expect(CATEGORIES).toContain(sample.category);
    const { samples } = JSON.parse(new TextDecoder().decode(packIndex())) as { samples: { id: string; category: string }[] };
    expect(samples.map(({ id, category }) => [id, category])).toEqual(SAMPLES.map(({ id, category }) => [id, category]));
  });

  it('are shown by category, in its order, and mixed across the categories for the home', () => {
    const fixture = (['Finance', 'Sport', 'Finance', 'Health', 'Finance', 'Sport'] as SampleCategory[]).map((category, at) => ({ id: `${category} ${at}`, category }));
    expect(sampleSections(fixture).map(({ category, samples }) => [category, samples.map(({ id }) => id)])).toEqual([
      ['Sport', ['Sport 1', 'Sport 5']],
      ['Health', ['Health 3']],
      ['Finance', ['Finance 0', 'Finance 2', 'Finance 4']],
    ]);
    expect(mixedSamples(fixture).map(({ id }) => id)).toEqual(['Sport 1', 'Health 3', 'Finance 0', 'Sport 5', 'Finance 2', 'Finance 4']);
    expect(mixedSamples([])).toEqual([]);
    // Every sample is in one section, and in the mix once
    expect(sampleSections(SAMPLES).flatMap(({ samples }) => samples)).toHaveLength(SAMPLES.length);
    expect(new Set(mixedSamples(SAMPLES)).size).toBe(SAMPLES.length);
  });

  it("are the app's samples/ folder: the index, and each one's bundle and picture", () => {
    const folder = packFolder('test');
    expect([...folder.keys()].sort()).toEqual(['index.json', ...SAMPLES.flatMap((sample) => [bundleName(sample), previewName(sample)])].sort());
    for (const sample of SAMPLES) {
      expect(new TextDecoder().decode(folder.get(previewName(sample)))).toBe(samplePreview(sample)!.svg);
    }
  });

  for (const sample of SAMPLES) {
    describe(sample.id, () => {
      it("has no slash in its id, which names its dagboard and goes in the dagboard's URL as it is", () => {
        expect(sample.id).not.toContain('/');
      });

      it('has an id that the app takes as the name of a dagboard it saves', () => {
        expect(dagboardNameProblem(sample.id)).toBeUndefined();
      });

      it("round-trips byte for byte in the app's own brick ids, with nothing lost", () => {
        const file = { title: sample.id, tags: [SAMPLE_TAG], dagboard: readDagboard(sample) };
        const text = writeDgb(file, APP_BRICKS);
        const read = readDgb(text, APP_BRICKS);
        expect(writeDgb(read, APP_BRICKS)).toBe(text);
        expect(equals(DagboardSchema, fromJson(DagboardSchema, read.dagboard as JsonValue), fromJson(DagboardSchema, file.dagboard as JsonValue))).toBe(true);
        expect(read.unresolved).toEqual([]);
        expect(read.title).toBe(sample.id);
      });

      it("has a .dgb file as the app writes it, which names the library's bricks by their module path from its root", () => {
        const text = readFileSync(dagboardFile(sample), 'utf8');
        expect(dagboardText(sample, readDagboard(sample))).toBe(text);
        const refs = [...text.matchAll(/"functionId": "([^"]*)"/g)].map(([, ref]) => ref!);
        expect(refs.length).toBeGreaterThan(0);
        for (const ref of refs) expect(ref).toMatch(/^(brickutils|examples|rexamples)\.[a-z0-9_.]+$/);
      });

      it('has a snapshot of nodes its DAG has, each with results', () => {
        const nodes = fromJson(DagboardSchema, readDagboard(sample) as JsonValue).dag?.nodes ?? {};
        const { results } = fromJson(DagResultsSchema, readJson(snapshotFile(sample)));
        expect(results.length).toBeGreaterThan(0);
        for (const { id, output } of results) {
          expect(nodes[id], `node ${id}`).toBeDefined();
          expect(output.case, `node ${id}`).toBe('results');
        }
      });

      it("has a picture of its first chart, drawn from its snapshot, an SVG of at most 8 KiB", () => {
        const preview = samplePreview(sample);
        expect(preview).toBeDefined();
        const { svg } = preview!;
        expect(svg.length).toBeLessThanOrEqual(8 * KIB);
        expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 240 100" fill="none">.+<\/svg>$/);
        // Drawn, with no text and nothing else to load
        expect(svg).toMatch(/<(polyline|rect|circle) /);
        expect(svg).not.toMatch(/<(text|image|script|use)\b|href=/);
      });

      it('packs as a bundle of at most 512 KiB, with its dagboard and snapshot', () => {
        const bytes = packSample(sample, 'test');
        expect(bytes.length).toBeLessThanOrEqual(512 * KIB);
        const { build, runtimes, dagboards } = readBundle(bytes);
        expect({ build, runtimes: runtimes.map(({ id }) => id?.name) }).toEqual({ build: 'test', runtimes: ['pyodide'] });
        expect(dagboards.map(({ id, searchMetadata, snapshot }) => ({ id, tags: searchMetadata?.multiValue.tags?.items, snapshot: snapshot !== undefined })))
          .toEqual([{ id: sample.id, tags: sample.tags, snapshot: true }]);
      });

      it('imports into a workspace with its snapshot', async () => {
        const store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
        stores.push(store);
        const router = createRouter({ store });
        await expect(router.unary(IMPORT_BUNDLE, { bundle: packSample(sample, 'test'), conflicts: 'skip' }, context))
          .resolves.toMatchObject({ imported: { dagboards: [sample.id] } });
        const get = (objectType: string) => router.unary('mq.object_store.SimpleObjectStore/GetObject', {
          objectRef: { bucket: { org: '_root', name: '_private', objectType }, ref: { objectId: sample.id } },
        }, context) as Promise<{ object: JsonValue; metadata: { searchMetadata: unknown } }>;
        const dagboard = await get('mq.dagboard.Dagboard');
        expect(dagboard.metadata.searchMetadata).toMatchObject({ singleValue: { description: `${sample.line} ${sample.credit}` } });
        const { object: snapshot } = await get('mq.dag.DagResults');
        expect(fromJson(DagResultsSchema, snapshot, { ignoreUnknownFields: true }).results.length)
          .toBe(fromJson(DagResultsSchema, readJson(snapshotFile(sample))).results.length);
      });
    });
  }
});

describe("another copy of the library's samples", () => {
  const index = () => readJson(join(LIBRARY_FOLDER, 'dagboards', 'index.json'));

  it('has its index checked: the library\'s gives its samples, and one the pages can\'t show is refused, naming the sample', () => {
    expect(parseSampleIndex(index(), 'the index')).toEqual(SAMPLES);
    const [first, second] = SAMPLES as [typeof SAMPLES[0], typeof SAMPLES[0]];
    expect(() => parseSampleIndex({}, 'the index')).toThrow('the index lists no samples: it has no "samples" array');
    expect(() => parseSampleIndex({ samples: [{ ...first, category: 'Astrology', tags: 'sample' }] }, 'the index'))
      .toThrow(`The sample 1, "${first.id}", of the index has a missing or wrong tags, category`);
    expect(() => parseSampleIndex({ samples: [first, 'x'] }, 'the index')).toThrow('The sample 2 of the index has a missing or wrong id, file, line, tags, credit, licence, category');
    expect(() => parseSampleIndex({ samples: [first, { ...second, file: first.file }] }, 'the index')).toThrow(`the index lists the sample "${second.id}", or its file ${first.file}, twice`);
  });

  it("reads a sample's uses, which an index may leave out, and refuses one it doesn't know", () => {
    const [first] = SAMPLES as [typeof SAMPLES[0]];
    const without = { ...first };
    delete without.uses;
    expect(parseSampleIndex({ samples: [{ ...without, uses: ['Teaching', 'Personal'] }] }, 'the index')).toEqual([{ ...without, uses: ['Teaching', 'Personal'] }]);
    expect(parseSampleIndex({ samples: [without] }, 'the index')).toEqual([without]);
    expect(() => parseSampleIndex({ samples: [{ ...without, uses: ['Astrology'] }] }, 'the index'))
      .toThrow(`The sample 1, "${first.id}", of the index has a missing or wrong uses`);
    expect(() => parseSampleIndex({ samples: [{ ...without, uses: 'Teaching' }] }, 'the index')).toThrow('has a missing or wrong uses');
  });

  it('packs from its own index and dagboards, with the snapshots recorded here, and refuses a sample that has none', () => {
    const folder = mkdtempSync(join(tmpdir(), 'samples-copy-'));
    try {
      const listed = SAMPLES.slice(0, 2).reverse();
      mkdirSync(join(folder, 'dagboards'));
      for (const sample of listed) copyFileSync(dagboardFile(sample), dagboardFile(sample, folder));
      const bricks = sampleBricks(['brickutils', 'examples', 'rexamples']);
      const packed = packFolder('test', listed, folder, bricks);
      expect(packed.get('index.json')).toEqual(packIndex(listed));
      expect([...packed.keys()].sort()).toEqual(['index.json', ...listed.flatMap((sample) => [bundleName(sample), previewName(sample)])].sort());
      expect(packed.get(bundleName(listed[0]!))).toEqual(packSample(listed[0]!, 'test'));

      const unrecorded = { ...listed[0]!, id: 'Unrecorded', file: 'unrecorded' };
      expect(() => packFolder('test', [...listed, unrecorded], folder, bricks)).toThrow(/The samples "Unrecorded" have no snapshot in .*snapshots: record them/);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
