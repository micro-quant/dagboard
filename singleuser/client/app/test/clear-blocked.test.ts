// @vitest-environment jsdom
// The page a load shows when Delete your data couldn't finish: it takes the app's place and the
// splash's, which would otherwise cover it, with a button that tries again.
import { SPLASH_ID } from '@microquant/ui-kit/core/common/common-loaders/brand-loader.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { showClearBlocked } from '../src/clear-blocked.ts';

afterEach(() => document.body.replaceChildren());

describe('showClearBlocked', () => {
  it("says to close the app's other tabs, in the app's place and the splash's", () => {
    const splash = Object.assign(document.createElement('div'), { id: SPLASH_ID });
    const root = document.createElement('div');
    document.body.append(splash, root);
    showClearBlocked(root);
    expect(document.getElementById(SPLASH_ID)).toBeNull();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Close the app's other tabs to finish deleting your data");
    expect(root.querySelector('button')?.textContent).toBe('Try again');
  });
});
