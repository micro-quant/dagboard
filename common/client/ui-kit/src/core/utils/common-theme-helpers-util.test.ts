// @vitest-environment jsdom
// A size in rem turns into pixels at the page's root font size, which the browser's text size
// sets, so a component that takes pixels, such as the code editor, grows with it.
import { afterEach, describe, expect, it } from 'vitest';

import { remStringToPxNumber } from './common-theme-helpers-util.ts';

afterEach(() => {
  document.documentElement.style.fontSize = '';
});

describe('remStringToPxNumber', () => {
  it('takes a rem as 16 px at the default text size', () => {
    document.documentElement.style.fontSize = '16px';
    expect(remStringToPxNumber('1rem')).toBe(16);
    expect(remStringToPxNumber('0.875rem')).toBe(14);
  });

  it('doubles at 200% text, as the rest of the page does', () => {
    document.documentElement.style.fontSize = '32px';
    expect(remStringToPxNumber('1rem')).toBe(32);
    expect(remStringToPxNumber('0.875rem')).toBe(28);
  });

  it("reads Mantine's calc form of a size", () => {
    document.documentElement.style.fontSize = '32px';
    expect(remStringToPxNumber('calc(1rem * var(--mantine-scale))')).toBe(32);
  });

  it('keeps a size in px as it is', () => {
    document.documentElement.style.fontSize = '32px';
    expect(remStringToPxNumber('14px')).toBe(14);
  });
});
