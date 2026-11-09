// The R libraries' checks in webR under Node, from what @microquant/r-bridge's npm run
// fetch puts in its .webr/, with R's recommended packages from the webR host's build cache:
// each library's testthat tests pass, every brick has a test, and the metadata the app reads from
// each brick's roxygen tags when it's built is what R's describe() gives for it.

import { create, fromJson, toJson } from '@bufbuild/protobuf';
import { ExtractTmpFnMetadataRequestSchema, FunctionMetadataSchema } from '@microquant/contracts/shared/faasd';
import type { RBridge } from '@microquant/r-bridge';
import { describeBrick } from '@microquant/r-bridge/library';
import { type NodeWebR, startRBridge } from '@microquant/r-bridge/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mountRPackages, rLibraries, runRTests, testFiles } from '../src/r.ts';
import { LIBRARY_ROOT } from '../src/samples.ts';

let webR: NodeWebR;
let bridge: RBridge;

beforeAll(async () => {
  ({ webR, bridge } = await startRBridge());
  await mountRPackages(webR);
}, 300_000);

afterAll(() => webR?.close());

const libraries = rLibraries();

it('has the R libraries', () => {
  expect(libraries.map(({ name }) => name)).toEqual(['rexamples']);
});

describe.each(libraries)('the R library $name', (library) => {
  it("passes its testthat tests", async () => {
    const outcomes = await runRTests(webR, bridge, library);
    expect(outcomes.length).toBeGreaterThan(library.bricks.length);
    expect(outcomes.filter(({ failures }) => failures.length > 0)).toEqual([]);
  }, 120_000);

  it('tests every brick', () => {
    const tests = testFiles(LIBRARY_ROOT, library.name).map(({ text }) => text).join('\n');
    expect(library.bricks.filter(({ path }) => !tests.includes(`brick("${path}")`)).map(({ path }) => path)).toEqual([]);
  });

  it("has each brick's metadata read from its tags as R's describe() reads it", async () => {
    for (const { path, code } of library.bricks) {
      const inR = toJson(FunctionMetadataSchema, await bridge.extractTmpFnMetadata(create(ExtractTmpFnMetadataRequestSchema, { code })));
      const read = toJson(FunctionMetadataSchema, fromJson(FunctionMetadataSchema, describeBrick(code)));
      expect({ path, metadata: read }).toEqual({ path, metadata: inR });
    }
  }, 60_000);
});
