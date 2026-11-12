// What Add a source says of the ways a source's environment differs from the workspace's.
import { describe, expect, it } from 'vitest';

import { differenceLines, fixLine } from './difference-lines.ts';

describe("a source's environment differences", () => {
  it('says each release on its own line', () => {
    expect(
      differenceLines([
        {
          kind: 'newer-release',
          release: 'py-2026.10',
          workspace: 'py-2026.04',
          required: true,
        },
        {
          kind: 'newer-release',
          release: 'py-2026.10',
          workspace: 'py-2026.04',
        },
        {
          kind: 'older-release',
          release: 'py-2025.10',
          workspace: 'py-2026.04',
        },
      ])
    ).toEqual([
      'Its library needs Python environment py-2026.10, and the workspace is on py-2026.04.',
      "It was made on Python environment py-2026.10, newer than the workspace's py-2026.04.",
      "It was made on Python environment py-2025.10, older than the workspace's py-2026.04.",
    ]);
  });

  it("groups the packages off Python's allow-list in one line, and those off R's by library", () => {
    expect(
      differenceLines([
        { kind: 'not-allowed', package: 'torch' },
        { kind: 'not-allowed', package: 'rpy2', runtime: 'r', library: 'fx' },
        { kind: 'not-allowed', package: 'jax' },
        { kind: 'not-allowed', package: 'xts', runtime: 'r', library: 'fx' },
      ])
    ).toEqual([
      "Its library declares torch and jax, which dagboard.ai's Python environment doesn't hold.",
      "Its R library fx declares rpy2 and xts, which dagboard.ai's R environment doesn't hold.",
    ]);
  });

  it('groups the missing packages and those at other versions by runtime, after the releases', () => {
    expect(
      differenceLines([
        {
          kind: 'missing',
          runtime: 'python',
          package: 'scipy',
          version: '1.14.0',
        },
        {
          kind: 'version',
          runtime: 'r',
          package: 'zoo',
          version: '1.8-12',
          workspace: '1.8-11',
        },
        {
          kind: 'missing',
          runtime: 'julia',
          package: 'DataFrames',
          version: '1.6',
        },
        {
          kind: 'older-release',
          release: 'py-2025.10',
          workspace: 'py-2026.04',
        },
      ])
    ).toEqual([
      "It was made on Python environment py-2025.10, older than the workspace's py-2026.04.",
      'Python packages the workspace lacks: scipy 1.14.0.',
      'julia packages the workspace lacks: DataFrames 1.6.',
      'R packages at other versions: zoo 1.8-12 (here 1.8-11).',
    ]);
  });

  it("names each floor the environment doesn't meet, Python by its name, in its order", () => {
    expect(
      differenceLines([
        { kind: 'not-allowed', package: 'torch' },
        {
          kind: 'floor',
          runtime: 'python',
          package: 'python',
          floor: '>=3.99',
          version: '3.14.2',
        },
        {
          kind: 'floor',
          runtime: 'r',
          package: 'R',
          floor: '>=4.7',
          version: '4.6.0',
          library: 'rfits',
        },
      ])
    ).toEqual([
      "Its library needs Python >=3.99, and dagboard.ai's Python environment has 3.14.2.",
      "Its R library rfits needs R >=4.7, and dagboard.ai's R environment has 4.6.0.",
      "Its library declares torch, which dagboard.ai's Python environment doesn't hold.",
    ]);
  });

  it("says where an R library's DESCRIPTION disagrees with renv.json or settings.json, with none and any version in words", () => {
    expect(
      differenceLines([
        {
          kind: 'mismatch',
          runtime: 'r',
          library: 'rrates',
          file: 'renv.json',
          package: 'dplyr',
          described: '*',
        },
        {
          kind: 'mismatch',
          runtime: 'r',
          library: 'rrates',
          file: 'renv.json',
          declared: '>=4.4',
          described: '>=4.3',
        },
        {
          kind: 'mismatch',
          runtime: 'r',
          library: 'rrates',
          file: 'settings.json',
          declared: '1.1.0',
        },
      ])
    ).toEqual([
      "Its R library rrates's DESCRIPTION and renv.json disagree on dplyr: any version and none.",
      "Its R library rrates's DESCRIPTION and renv.json disagree on R: >=4.3 and >=4.4.",
      "Its R library rrates's DESCRIPTION and settings.json disagree on its version: none and 1.1.0.",
    ]);
  });

  it("offers a package for the workspace's pyenv.json with its floor, or alone for any version", () => {
    expect(fixLine({ package: 'scipy', version: '>=1.14' })).toBe(
      "Add scipy >=1.14 to this workspace's pyenv.json"
    );
    expect(fixLine({ package: 'statsmodels', version: '*' })).toBe(
      "Add statsmodels to this workspace's pyenv.json"
    );
  });

  it('says nothing where nothing differs', () => {
    expect(differenceLines([])).toEqual([]);
  });
});
