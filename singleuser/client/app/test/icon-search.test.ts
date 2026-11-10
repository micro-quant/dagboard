// @vitest-environment jsdom
// The icon picker's search over all of Tabler's icons, which it loads from the app's own bundle:
// nothing is fetched or stored.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchIcons, TERM_LIMIT } from '../src/icons/search.ts';
import { hasIcon } from '../src/icons/store.ts';

const fetches = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', fetches);
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  // Nothing went over the network or into the browser's storage
  expect(fetches).not.toHaveBeenCalled();
  expect(localStorage.length + sessionStorage.length).toBe(0);
});

describe("the icon picker's search", () => {
  it("finds Tabler's icons for each term, the name itself first", async () => {
    const found = await searchIcons('rocket, tabler:chart-bar');

    expect(found[0]).toBe('tabler:rocket');
    expect(found).toContain('tabler:rocket-off');
    expect(found).toContain('tabler:chart-bar');
    expect(found.indexOf('tabler:chart-bar')).toBeLessThan(found.indexOf('tabler:chart-bar-off'));
    expect(found.every((name) => hasIcon(name))).toBe(true);
  });

  it('finds aliases, and at most TERM_LIMIT icons a term', async () => {
    expect(await searchIcons('123')).toContain('tabler:123');
    expect(await searchIcons('a')).toHaveLength(TERM_LIMIT);
  });

  it('finds nothing in another set, or for no term', async () => {
    expect(await searchIcons('mdi:home')).toEqual([]);
    expect(await searchIcons(' , ')).toEqual([]);
  });
});
