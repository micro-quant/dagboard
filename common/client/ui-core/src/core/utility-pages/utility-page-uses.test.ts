// Every page here that shows in place of another takes UtilityPage's frame, which scrolls itself,
// rather than a box the window's height, which the app's page can't scroll past.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('the utility pages', () => {
  it('frames every page here, none of which sets its own height', () => {
    const folder = fileURLToPath(new URL('./', import.meta.url));
    const pages = readdirSync(folder).filter(
      (name) =>
        name.endsWith('Page.tsx') &&
        !name.endsWith('.test.tsx') &&
        name !== 'UtilityPage.tsx',
    );

    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) {
      const source = readFileSync(join(folder, page), 'utf8');
      expect(source, page).toContain('<UtilityPage');
      expect(source, page).not.toMatch(/\bh='100vh'/);
    }
  });
});
