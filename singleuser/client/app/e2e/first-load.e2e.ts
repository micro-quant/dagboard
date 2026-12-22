// The first load, frame by frame, in a new profile at 1280 × 800: the app's own layout, the
// sidebar, in every frame that shows the app or index.html's copy of the first visit's home,
// and never ui-core's header or main menu; no text in the main area before Geist has loaded, which
// would move when it swaps in; in dark mode, no white frame after the browser's first; the
// home's layout shift under 0.05, on the welcome and on the home with a dagboard; and the welcome's
// largest contentful paint within its budget, over a throttled link. The frames are Chromium's screencast, the layout shift its layout-shift entries and
// the paint its largest-contentful-paint entries, so it runs in Chromium. A white frame is attached
// to the test. The paint is a timing, so reported, and a failure over budget only with --budgets.
import { HOME_CHIPS, SAMPLES } from '@microquant/samples';
import type { BrowserContext, CDPSession, Page } from '@playwright/test';
import { expect, failsOverBudget, openSample, test } from './fixtures.ts';

const VIEWPORT = { width: 1280, height: 800 };
const SAMPLE_COUNT = SAMPLES.length;
const CLS_BUDGET = 0.05;
/** Step 0's desktop link, 50 Mbit/s with 40 ms RTT, as the timings' (timings.e2e.ts). */
const LINK = { mbps: 50, rttMs: 40 };
/** The static landing's LCP on that link, 152 ms, and 300 ms more. */
const LCP_BUDGET_MS = 152 + 300;
/** A frame is white when more than half its pixels are. */
const WHITE_SHARE = 0.5;

interface FirstLoad {
  /** Whether a frame showed the shell without the sidebar, ui-core's header or its main menu. */
  noSidebar: boolean;
  header: boolean;
  menu: boolean;
  /** Whether the page's main area showed text before Geist had loaded, so that it moved when Geist swapped in. */
  fallbackFont: boolean;
  /** The layout shift, without the shifts that follow an input. */
  cls: number;
  /** Each of those shifts of 0.001 or more, with what it moved, which a failure names, since CI's traces may be out of reach. */
  shifts: string[];
  /** The largest contentful paint before an input, in ms from the navigation, and what it painted. */
  lcp?: number;
  lcpElement?: string;
}

declare global {
  interface Window {
    e2eFirstLoad?: FirstLoad;
  }
}

/** Watches each frame of the page's first load, and its layout shifts. */
async function watchFirstLoad(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const seen: FirstLoad = { noSidebar: false, header: false, menu: false, fallbackFont: false, cls: 0, shifts: [] };
    // An element as a failure names it: its tag, test id and first class
    const named = (node: Node | null): string => {
      if (!(node instanceof Element)) return String(node?.nodeName);
      const testId = node.getAttribute('data-testid');
      return `${node.tagName.toLowerCase()}${testId === null ? '' : `[data-testid=${testId}]`}${node.classList.length > 0 ? `.${node.classList[0]}` : ''}`;
    };
    const box = ({ x, y, width, height }: DOMRectReadOnly): string => `${Math.round(width)}×${Math.round(height)} at ${Math.round(x)},${Math.round(y)}`;
    window.e2eFirstLoad = seen;
    new PerformanceObserver((list) => {
      type Source = { node: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly };
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean; sources: Source[] })[]) {
        if (entry.hadRecentInput) {
          continue;
        }
        seen.cls += entry.value;
        // The prompt's typed placeholder moves its caret in shifts of no weight
        if (entry.value >= 0.001) {
          const moved = entry.sources.map((source) => `${named(source.node)} from ${box(source.previousRect)} to ${box(source.currentRect)}`);
          seen.shifts.push(`${entry.value.toFixed(4)} at ${Math.round(entry.startTime)} ms: ${moved.join(', ')}`);
        }
      }
    }).observe({ type: 'layout-shift', buffered: true });
    // An input stops the largest contentful paint
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { element: Element | null })[]) {
        seen.lcp = entry.startTime;
        seen.lcpElement = named(entry.element);
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    const start = performance.now();
    const frame = () => {
      // What shows: index.html's copy of the home over the app, once its fonts have loaded, or the app
      const copy = document.getElementById('prerendered-home');
      const shown = copy === null ? document.getElementById('root') : copy.hasAttribute('data-waiting') ? null : copy;
      // The shell, ui-core's AppShell, with no sidebar in it: the app's own, or the copy's navbar, since the copy has no tests' ids
      if (copy === null && document.querySelector('.mantine-AppShell-root') !== null && document.querySelector('[data-testid="sidebar"]') === null) {
        seen.noSidebar = true;
      }
      if (shown === copy && copy !== null && copy.querySelector('.mantine-AppShell-root') !== null && copy.querySelector('.mantine-AppShell-navbar') === null) {
        seen.noSidebar = true;
      }
      seen.header ||= document.querySelector('.mantine-AppShell-header') !== null;
      seen.menu ||= document.querySelector('[data-tour^="main-menu-"]') !== null;
      seen.fallbackFont ||= (shown?.querySelector('main')?.textContent?.trim() ?? '') !== '' && !document.fonts.check("1em 'Geist'");
      if (performance.now() - start < 15_000) {
        requestAnimationFrame(frame);
      }
    };
    requestAnimationFrame(frame);
  });
}

/** Records the page's frames, as JPEGs in base64, until the function it gives, which returns them. */
async function screencast(context: BrowserContext, page: Page): Promise<() => Promise<string[]>> {
  const cdp: CDPSession = await context.newCDPSession(page);
  const frames: string[] = [];
  cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
    frames.push(data);
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 70 });
  return async () => {
    await cdp.send('Page.stopScreencast');
    await cdp.detach();
    return frames;
  };
}

/**
 * The share of each frame's pixels that are near white, which a blank page of `context` decodes one
 * at a time: Chromium fails to decode some of 80 at once, as an animated page gives.
 */
async function whiteShares(context: BrowserContext, frames: string[]): Promise<number[]> {
  const blank = await context.newPage();
  const shares = await blank.evaluate(async (frames) => {
    const shares: number[] = [];
    for (const data of frames) {
      const image = new Image();
      image.src = `data:image/jpeg;base64,${data}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const drawn = canvas.getContext('2d')!;
      drawn.drawImage(image, 0, 0);
      const pixels = drawn.getImageData(0, 0, image.width, image.height).data;
      let white = 0;
      for (let at = 0; at < pixels.length; at += 4) {
        white += pixels[at]! > 235 && pixels[at + 1]! > 235 && pixels[at + 2]! > 235 ? 1 : 0;
      }
      shares.push(white / (pixels.length / 4));
    }
    return shares;
  }, frames);
  await blank.close();
  return shares;
}

/** Waits for the layout shifts that follow the last change on the page, then reads what the first load showed. */
async function firstLoad(page: Page): Promise<FirstLoad> {
  await page.waitForTimeout(1_000);
  return (await page.evaluate(() => window.e2eFirstLoad))!;
}

const noOtherLayout = (seen: FirstLoad) => ({ noSidebar: seen.noSidebar, header: seen.header, menu: seen.menu, fallbackFont: seen.fallbackFont });

test('the first load shows only the app’s layout, with no white frame in dark mode, no layout shift, and the welcome painted as soon as the landing', async ({ newContext, server, browserName }, testInfo) => {
  test.skip(browserName !== 'chromium', "the frames are Chromium's screencast, the layout shift its layout-shift entries and the paint its largest-contentful-paint entries");

  const paints: Record<string, { ms?: number; element?: string }> = {};
  for (const colorScheme of ['light', 'dark'] as const) {
    server.link = LINK;
    const context = await newContext({ viewport: VIEWPORT, colorScheme });
    await watchFirstLoad(context);
    const page = await context.newPage();
    const stop = await screencast(context, page);
    await page.goto('/~');
    // The welcome's one row
    await expect(page.getByTestId('sample-tile')).toHaveCount(Math.min(SAMPLE_COUNT, 4));
    const seen = await firstLoad(page);
    const frames = await stop();
    server.link = {};
    paints[colorScheme] = { ms: seen.lcp, element: seen.lcpElement };

    expect(noOtherLayout(seen), `the ${colorScheme} welcome's frames`).toEqual({ noSidebar: false, header: false, menu: false, fallbackFont: false });
    expect(seen.cls, `the ${colorScheme} welcome's layout shift: ${seen.shifts.join('; ')}`).toBeLessThan(CLS_BUDGET);
    if (colorScheme === 'dark') {
      // The first frame is the browser's blank page, before the app's
      const shares = await whiteShares(context, frames);
      const white = shares.flatMap((share, at) => (at > 0 && share > WHITE_SHARE ? [at] : []));
      for (const at of white) {
        await testInfo.attach(`white-frame-${at}.jpg`, { body: Buffer.from(frames[at]!, 'base64'), contentType: 'image/jpeg' });
      }
      expect(white, `the white frames of ${frames.length}`).toEqual([]);
    }
    // So its Service Worker's downloads leave the link to the next first visit
    await context.close();
  }
  // A timing, so reported, as the timings test's are, and a failure over budget only with --budgets
  const lcp = { browser: browserName, paints, budgetMs: LCP_BUDGET_MS, link: LINK };
  console.log(`The welcome's largest contentful paint: ${JSON.stringify(lcp)}`);
  await testInfo.attach('largest-contentful-paint', { body: JSON.stringify(lcp, null, 1), contentType: 'application/json' });
  for (const [scheme, { ms, element }] of Object.entries(paints)) {
    expect(ms, `the ${scheme} welcome's largest contentful paint`).toBeDefined();
    // The copy's headline, before the app's JavaScript
    expect(element, `what the ${scheme} welcome's largest contentful paint painted`).toMatch(/^h1\b/);
    if (failsOverBudget(browserName)) {
      expect(ms!, `the ${scheme} welcome's largest contentful paint, in ms`).toBeLessThanOrEqual(LCP_BUDGET_MS);
    }
  }

  // The home once the workspace has a dagboard, with the samples' row over the dagboards, on a
  // repeat visit: its page loads once the Service Worker controls the sample's, so it controls this
  // one too, and index.html's script removes the copy of the first visit's welcome
  const context = await newContext({ viewport: VIEWPORT });
  const sample = await context.newPage();
  await openSample(sample, 'prices-and-indicators');
  await sample.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 120_000 });
  await watchFirstLoad(context);
  const page = await context.newPage();
  await page.goto('/~');
  const row = page.getByRole('region', { name: 'Samples' });
  // The first few chips, and All samples
  await expect(row.getByRole('link')).toHaveCount(Math.min(SAMPLE_COUNT, HOME_CHIPS) + 1);
  await expect(page.locator('main .mantine-Skeleton-root')).toHaveCount(0);
  const seen = await firstLoad(page);
  expect(noOtherLayout(seen), "the home's frames").toEqual({ noSidebar: false, header: false, menu: false, fallbackFont: false });
  expect(seen.cls, `the home's layout shift: ${seen.shifts.join('; ')}`).toBeLessThan(CLS_BUDGET);
});
