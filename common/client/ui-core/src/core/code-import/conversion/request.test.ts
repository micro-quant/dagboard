// A conversion's request: the code's bytes and its data files', or a repo's URL with its data
// files, the trimmed prompt and the org, if there is one.
import type { CodeImport, CodeImportRepoRequest, CodeImportRequest } from '@microquant/api-core';
import { describe, expect, it } from 'vitest';

import { convertPicked } from './request.ts';

const file = (name: string, text = 'x') => new File([text], name);
const RESULT = { answer: 'done' };

/** A code import that keeps the requests it gets. */
function recording(repos = true) {
  const requests: (CodeImportRequest | CodeImportRepoRequest)[] = [];
  const codeImport: CodeImport = {
    convert: (request) => {
      requests.push(request);
      return Promise.resolve(RESULT);
    },
    ...(repos && {
      convertRepo: (request: CodeImportRepoRequest) => {
        requests.push(request);
        return Promise.resolve(RESULT);
      },
    }),
  };
  return { codeImport, requests };
}

const signal = new AbortController().signal;

describe("a conversion's request", () => {
  it("holds the code and its data files' bytes, the trimmed prompt and the org", async () => {
    const { codeImport, requests } = recording();
    const picked = { code: file('r.py', 'print(1)'), data: [file('s.json', '{}')], prompt: ' Weekly ' };
    await expect(convertPicked(codeImport, picked, 'acme', () => {}, signal)).resolves.toBe(RESULT);
    expect(requests).toEqual([
      { code: { name: 'r.py', data: new TextEncoder().encode('print(1)') }, data: [{ name: 's.json', data: new TextEncoder().encode('{}') }], prompt: 'Weekly', org: 'acme' },
    ]);
  });

  it("sends no data files with a workbook or a CSV file, and no org without one", async () => {
    const { codeImport, requests } = recording();
    await convertPicked(codeImport, { code: file('sales.csv'), data: [file('s.json')], prompt: '' }, undefined, () => {}, signal);
    expect(requests[0]).toEqual({ code: { name: 'sales.csv', data: new TextEncoder().encode('x') }, data: [], prompt: '' });
  });

  it("holds a repo's URL with its data files, on a backend that reads repos", async () => {
    const { codeImport, requests } = recording();
    await convertPicked(codeImport, { code: null, repo: 'https://github.com/ada/sales', data: [file('a.csv')], prompt: 'p ' }, undefined, () => {}, signal);
    expect(requests[0]).toEqual({ repo: 'https://github.com/ada/sales', data: [{ name: 'a.csv', data: new TextEncoder().encode('x') }], prompt: 'p' });
  });

  it("is refused for a repo on a backend that doesn't read them", async () => {
    const { codeImport } = recording(false);
    await expect(convertPicked(codeImport, { code: null, repo: 'https://github.com/ada/sales', data: [], prompt: '' }, undefined, () => {}, signal)).rejects.toThrow(
      'This app converts files of code, not repos.'
    );
  });
});
