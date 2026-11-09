import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const css = readFileSync(new URL('./globals.css', import.meta.url), 'utf8');
// The print block: from its @media to the first brace that closes a line's first column
const print = css.slice(
  css.indexOf('@media print {'),
  css.indexOf('\n}', css.indexOf('@media print {'))
);

describe("the app's print style", () => {
  test('shows whatever overflows, but keeps text cut to its lines cut', () => {
    expect(print).toContain('overflow: visible !important;');
    const clamp = print.slice(print.indexOf('[data-line-clamp] {'));
    expect(clamp.slice(0, clamp.indexOf('}'))).toContain(
      'overflow: hidden !important;'
    );
  });
});

// The forced-colours block: from its @media to the first brace that closes a line's first column
const forced = css.slice(
  css.indexOf('@media (forced-colors: active) {'),
  css.indexOf('\n}', css.indexOf('@media (forced-colors: active) {'))
);

describe("the app's style in forced colours", () => {
  test("outlines AG Grid's focused header cell, cell and checkbox, as forced colours drop its box-shadow", () => {
    expect(forced).toContain('.ag-root-wrapper :focus-visible,');
    expect(forced).toContain(
      '.ag-root-wrapper .ag-checkbox-input-wrapper:focus-within {'
    );
    // In a system colour, which forced colours keep, over the grid's own outline: none
    expect(forced).toContain('outline: 2px solid Highlight !important;');
  });
});

// The dark scheme's block: from its selector to the first brace that closes a line's first column
const DARK = "[data-mantine-color-scheme='dark'] {";
const dark = css.slice(css.indexOf(DARK), css.indexOf('\n}', css.indexOf(DARK)));

describe("the app's focus rings in the dark scheme", () => {
  test("are in the primary's text colour, as the primary's fill is under 3:1 on the cards and tables", () => {
    expect(css.indexOf(DARK)).toBeGreaterThan(-1);
    for (const ring of [
      '.mantine-focus-auto:focus-visible,',
      '.mantine-focus-always:focus,',
      '.mantine-Switch-input:focus-visible + .mantine-Switch-track,',
      '.mantine-Chip-input:focus-visible + .mantine-Chip-label {',
    ]) {
      expect(dark).toContain(ring);
    }
    expect(dark).toContain('outline-color: var(--mantine-color-anchor);');
    // A segment's ring, which Mantine draws from a variable on its label
    expect(dark).toMatch(
      /\.mantine-SegmentedControl-input\[data-focus-ring\]:focus:focus-visible\s*\+ \.mantine-SegmentedControl-label \{\s*--segmented-control-outline: 2px solid var\(--mantine-color-anchor\);/
    );
  });
});
