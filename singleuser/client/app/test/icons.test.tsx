// @vitest-environment jsdom
// The app's icons: ui-kit's CustomIcon draws the subset offline under both of the
// code's spellings, and microQuant's own, a name the app lacks draws the fallback, and a
// Tabler name outside the subset draws once all of Tabler's icons have loaded. Nothing is fetched
// or stored. The picker's search, which loads all of Tabler's, is in icon-search.test.ts, as a page
// loads them once: here they haven't loaded before the test that waits for them.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { DAGBOARD_FUNCTION_ICON, DAGBOARD_INPUT_ICON, DAGBOARD_VIZ_ICON, LINK_BRICK_ICON } from '@microquant/ui-kit/core/utils/constants.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FALLBACK_ICON, hasIcon, loadTabler } from '../src/icons/store.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// All of Tabler's icons load only once a test lets them, so a test can see them loading
const tabler = vi.hoisted(() => {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  return { released, release };
});
vi.mock('@iconify-json/tabler/icons.json', async (importOriginal) => {
  await tabler.released;
  return importOriginal();
});

let root: Root;
let container: HTMLDivElement;
const fetches = vi.fn();

beforeEach(() => {
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  vi.stubGlobal('fetch', fetches);
  localStorage.clear();
  sessionStorage.clear();
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  // Nothing went over the network or into the browser's storage
  expect(fetches).not.toHaveBeenCalled();
  expect(localStorage.length + sessionStorage.length).toBe(0);
});

/** Draws each icon with ui-kit's CustomIcon, and gives each one's SVG, or '' for none. */
async function draw(...icons: string[]): Promise<() => string[]> {
  await act(async () =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          {icons.map((icon) => (
            <span key={icon} data-name={icon}>
              <CustomIcon icon={icon} />
            </span>
          ))}
        </MantineEmotionProvider>
      </MantineProvider>,
    ),
  );
  return () => [...container.querySelectorAll('[data-name]')].map((span) => span.querySelector('svg')?.innerHTML ?? '');
}

describe("the app's icons", () => {
  it("draw the code's names offline, Tabler's as tabler:name and tabler-name alike", async () => {
    const svgs = await draw('tabler:device-floppy', 'tabler-device-floppy', 'logos:momentjs', 'fa6-solid:grip-lines', 'mi:image');

    const [colon, dash, ...others] = svgs();
    expect(colon).toContain('<path');
    expect(dash).toBe(colon);
    for (const svg of others) expect(svg).toContain('<');
  });

  it('draw the fallback for a name the app lacks', async () => {
    const svgs = await draw('mdi:home', FALLBACK_ICON);

    const [missing, fallback] = svgs();
    expect(fallback).toContain('<path');
    expect(missing).toBe(fallback);
  });

  it("draw each kind's brick icon, microQuant's own, rather than the fallback", async () => {
    const svgs = await draw(DAGBOARD_INPUT_ICON, DAGBOARD_FUNCTION_ICON, LINK_BRICK_ICON, DAGBOARD_VIZ_ICON, FALLBACK_ICON);

    const drawn = svgs();
    for (const brick of drawn.slice(0, 4)) expect(brick).toContain('<path');
    expect(new Set(drawn).size).toBe(5);
  });

  it("draw a Tabler name outside the subset once all of Tabler's icons have loaded", async () => {
    expect(hasIcon('tabler:rocket')).toBe(false);
    const svgs = await draw('tabler:rocket', FALLBACK_ICON);
    // nothing, rather than the fallback, while they load
    expect(svgs()[0]).toBe('');

    tabler.release();
    await act(() => loadTabler());

    const [rocket, fallback] = svgs();
    expect(rocket).toContain('<path');
    expect(rocket).not.toBe(fallback);
    expect(hasIcon('tabler-rocket')).toBe(true);
  });
});
