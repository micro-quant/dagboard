// default-sources.json's format (src/sources/default-sources.ts): each source a git repo at the
// release tag a new workspace starts it at, with the libraries it holds.

import { describe, expect, it } from 'vitest';
import { defaultSourcesLibraries, parseDefaultSources } from '../src/sources.ts';

const SHA = 'ab'.repeat(32);
const file = (sources: unknown[]) => ({ format: 'default-sources/2', sources });
const BRICKUTILS = { name: 'brickutils', title: 'brickutils', repo: 'github.com/micro-quant/brickutils', ref: 'v1.4.11', libraries: ['brickutils'] };
const SAMPLES = { name: 'examples', title: 'Samples', repo: 'github.com/micro-quant/samples', ref: 'v1.4.11', libraries: ['examples', 'rexamples'] };

describe('default-sources.json', () => {
  it("reads each source's repo, release tag and libraries, and the SHA-256 of its release's archive where it names one", () => {
    expect(parseDefaultSources(file([BRICKUTILS, { ...SAMPLES, sha256: SHA }]))).toEqual({
      format: 'default-sources/2', sources: [BRICKUTILS, { ...SAMPLES, sha256: SHA }],
    });
    expect(defaultSourcesLibraries([BRICKUTILS, SAMPLES])).toEqual(['brickutils', 'examples', 'rexamples']);
  });

  it('refuses another format', () => {
    expect(() => parseDefaultSources({ format: 'default-sources/1', archives: { url: 'default-sources/', fetch: 'precache' }, sources: [] }))
      .toThrow(/format default-sources\/2/);
  });

  it("refuses a name a local source couldn't have, or another's", () => {
    expect(() => parseDefaultSources(file([{ ...SAMPLES, name: 'Samples' }]))).toThrow(/isn't a source's name/);
    // Its dagboards' pages would be the app's own
    expect(() => parseDefaultSources(file([{ ...SAMPLES, name: 'samples' }]))).toThrow(/names one of the app's pages/);
    expect(() => parseDefaultSources(file([{ ...SAMPLES, name: 'workspace' }]))).toThrow(/browser workspace's name/);
    expect(() => parseDefaultSources(file([SAMPLES, { ...SAMPLES, libraries: ['other'] }]))).toThrow(/another source is called examples/);
  });

  it("refuses a repo off GitHub and GitLab, a ref that isn't a version tag, and libraries that aren't names or that two sources hold", () => {
    expect(() => parseDefaultSources(file([{ ...SAMPLES, repo: 'micro-quant/samples' }]))).toThrow(/github\.com\/<owner>\/<repo>/);
    expect(() => parseDefaultSources(file([{ ...SAMPLES, repo: 'example.com/micro-quant/samples' }]))).toThrow(/github\.com\/<owner>\/<repo>/);
    for (const ref of ['main', 'library/v1.4.11', '1.4.11', undefined]) {
      expect(() => parseDefaultSources(file([{ ...SAMPLES, ref }])), String(ref)).toThrow(/release tag a new workspace reads it at/);
    }
    for (const libraries of [[], ['ex.amples'], ['a/b'], undefined]) {
      expect(() => parseDefaultSources(file([{ ...SAMPLES, libraries }])), String(libraries)).toThrow(/lists the libraries it holds by name/);
    }
    expect(() => parseDefaultSources(file([BRICKUTILS, { ...SAMPLES, libraries: ['brickutils'] }]))).toThrow(/Two default sources hold the library brickutils/);
    expect(() => parseDefaultSources(file([{ ...SAMPLES, sha256: 'abc' }]))).toThrow(/sha256 is its release's source archive's SHA-256/);
  });
});
