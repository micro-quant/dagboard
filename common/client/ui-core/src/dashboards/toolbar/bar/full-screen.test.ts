// The toolbar's Full screen, which turns to Exit full screen in the full view.
import { describe, expect, it } from 'vitest';

import { fullScreenButton } from './full-screen.ts';

describe("the toolbar's Full screen", () => {
  it('maximizes outside the full view, and minimizes in it', () => {
    expect(fullScreenButton(false)).toEqual({
      label: 'Full screen',
      icon: 'tabler:maximize',
    });
    expect(fullScreenButton(true)).toEqual({
      label: 'Exit full screen',
      icon: 'tabler:minimize',
    });
  });
});
