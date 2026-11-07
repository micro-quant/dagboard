// What Add a source says of the ways a source's environment differs from the workspace's.
import { describe, expect, it } from 'vitest';

import { differenceLines } from './difference-lines.ts';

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

  it('says nothing where nothing differs', () => {
    expect(differenceLines([])).toEqual([]);
  });
});
