// The library's samples on Pyodide in Node: each one fits its bricks' API, as the libraries' files
// that the default sources' repos keep describe the bricks, and computes on the monoserver's Pyodide harness
// (@microquant/monoserver/node) with no node failing, as the app's first run computes it. The
// bricks that call web APIs get the answers recorded in answers/. No result is compared with a
// snapshot: the app's own test:pyodide does that (singleuser/samples).

import { join } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { defaultRepos, pyodideMonoserver, type PyodideMonoserver } from '@microquant/monoserver/node';
import { ObjectStore } from '@microquant/monoserver/store';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeProblems } from '../../src/compute.ts';
import { ANSWERS_FOLDER, apiProblems, describedBricks, libraryNames, type LibraryFileJson, readSamples, sampleBrickIds, SAMPLES_ROOT } from '../../src/samples.ts';

const { samples } = readSamples();
const ids = sampleBrickIds(libraryNames());

let monoserver: PyodideMonoserver;
let store: ObjectStore;

beforeAll(async () => {
  store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
  monoserver = await pyodideMonoserver({ store }, [], { answers: join(SAMPLES_ROOT, ANSWERS_FOLDER) });
});

afterAll(() => {
  monoserver?.close();
  store?.close();
});

describe("the library's samples", () => {
  it("fit their bricks' API", () => {
    const bricks = describedBricks(defaultRepos().libraries as unknown as LibraryFileJson[]);
    expect(samples.flatMap((sample) => apiProblems(sample, bricks, ids))).toEqual([]);
  });

  for (const sample of samples) {
    it(`computes "${sample.id}"`, async () => {
      expect(await computeProblems(monoserver.client, sample)).toEqual([]);
    });
  }
});
