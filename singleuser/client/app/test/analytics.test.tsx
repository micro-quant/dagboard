// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://dagboard.ai/"}
// The analytics, on the app's harness, with Plausible's endpoint stubbed: a page view
// for the page the app opens at and each path it goes to after, named by the route's pattern and
// never by the dagboard's name or the query but for a visit's source, as a launch's `?ref=` or
// `utm_` link gives it, a 404 for a page the workspace lacks, the app's events
// on the page's pattern, the referrer's origin only, and no cookie or storage. Before the tracker
// starts, an event goes nowhere.
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import type { AnyRouter } from '@tanstack/react-router';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routePattern, sourceQuery, startAnalytics, trackEvent } from '../src/analytics.ts';
import { APP_SHELL_SLOTS } from '../src/shell-slots.ts';
import { closeApp, eventually, openApp, type OpenApp } from './app.tsx';

const DAGBOARD = settingsAndLayouts as unknown as DagboardJson;
const SECRET = { org: '_root', bucket: '_private', id: 'my-private-dagboard' };
const ENDPOINT = 'https://plausible.io/api/event';

/** What went to Plausible. */
let events: Record<string, unknown>[];
let stop: (() => void) | undefined;

beforeEach(() => {
  events = [];
  const fetch = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) !== ENDPOINT) {
      return fetch(input, init);
    }
    events.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(null, { status: 202 });
  });
});

afterEach(() => {
  stop?.();
  stop = undefined;
});

/** The page views sent so far, by their URL. */
const pageViews = () => events.filter(({ n }) => n === 'pageview').map(({ u }) => u);

/** Opens the app at `path`, counting its page views. */
const open = (path: string) =>
  openApp(path, (router) => {
    stop = startAnalytics({ domain: 'dagboard.ai', router });
  });

/** Goes to `path`, as a link does, and waits for the router to load its page. */
async function go(app: OpenApp, path: string) {
  await act(async () => {
    const loaded = new Promise<void>((resolve) => {
      const stop = app.router.subscribe('onLoad', () => {
        stop();
        resolve();
      });
    });
    void app.router.navigate({ href: path });
    await loaded;
  });
}

describe('the analytics', () => {
  it('count nothing before they start', async () => {
    // The tracker starts once a page: a page of its own, whichever test started it before
    vi.resetModules();
    const fresh = await import('../src/analytics.ts');
    fresh.trackEvent('Prompt sent');
    expect(events).toEqual([]);
  });

  it("count the page the app opens at and each path after, by the route's pattern, never the dagboard's name or the query", async () => {
    const seeded = await openApp('/');
    await seeded.backend.dagboardRepository.put(SECRET, DAGBOARD, { singleValue: { description: 'Mine' } });
    closeApp();

    const app = await open('/dagboards/my-private-dagboard?layout=xl');
    await eventually(() => expect(pageViews()).toEqual(['https://dagboard.ai/dagboards/:dashboardId']));
    // the first page view's, after what the page that the test before left may still send
    expect(events.find(({ n }) => n === 'pageview')).toMatchObject({ n: 'pageview', d: 'dagboard.ai', r: null });

    // A search param alone is the same page
    await go(app, '/dagboards/my-private-dagboard?layout=sm');
    await go(app, '/dagboards');
    await go(app, '/dagboards/not-in-the-workspace');
    await go(app, '/');
    await go(app, '/no/such/page');
    await eventually(() =>
      expect(pageViews()).toEqual([
        'https://dagboard.ai/dagboards/:dashboardId',
        'https://dagboard.ai/dagboards',
        'https://dagboard.ai/404',
        'https://dagboard.ai/',
        'https://dagboard.ai/404',
      ]),
    );
    expect(JSON.stringify(events)).not.toMatch(/private|layout/);
    expect(document.cookie).toBe('');
    expect(Object.keys(localStorage).filter((key) => key.includes('plausible'))).toEqual([]);
  });

  it("keep a visit's source from a link's ref and utm_ parameters, and no other parameter", async () => {
    expect(sourceQuery('?ref=hn&q=mine&utm_source=news&utm_medium=post&utm_campaign=launch&utm_content=top&utm_term=dag&source=x')).toBe(
      '?ref=hn&utm_source=news&utm_medium=post&utm_campaign=launch&utm_content=top&utm_term=dag&source=x',
    );
    expect(sourceQuery('?layout=xl')).toBe('');
    expect(sourceQuery('')).toBe('');

    const app = await open('/?ref=producthunt&utm_campaign=launch&layout=xl');
    await eventually(() => expect(pageViews()).toEqual(['https://dagboard.ai/?ref=producthunt&utm_campaign=launch']));
    // The link still opens the home, with its parameters
    expect(app.router.state.location.pathname).toBe('/');
    expect(app.router.state.location.searchStr).toContain('ref=producthunt');
  });

  it("name a brick's page by its pattern, and send the app's events on the page's pattern, with their props", async () => {
    const app = await open('/');
    await eventually(() => expect(pageViews()).toEqual(['https://dagboard.ai/']));
    expect(routePattern(app.router)).toBe('/');
    const at = (fullPath: string, pathname: string) =>
      ({ state: { location: { pathname }, matches: [{ fullPath: '/', pathname: '/', status: 'success' }, { fullPath, pathname, status: 'success' }] } }) as unknown as AnyRouter;
    expect(routePattern(at('/$owner/$space/bricks/$', '/me/main/bricks/prices/sma.py'))).toBe('/:owner/:space/bricks/*');
    expect(routePattern(at('/samples/$file', '/samples/co2-at-mauna-loa'))).toBe('/samples/:file');
    expect(routePattern(at('/preview/$dashboardId', '/preview/my-private-dagboard'))).toBe('/preview/:dashboardId');

    trackEvent('Sample opened', { sample: 'co2-at-mauna-loa' });
    // The shared shell's, through its slot
    APP_SHELL_SLOTS.track!('AI linked', { provider: 'anthropic' });
    APP_SHELL_SLOTS.track!('Prompt sent', {});
    await eventually(() => expect(events.filter(({ n }) => n !== 'pageview' && n !== 'engagement')).toHaveLength(3));
    expect(events.filter(({ n }) => n !== 'pageview' && n !== 'engagement')).toEqual([
      expect.objectContaining({ n: 'Sample opened', u: 'https://dagboard.ai/', p: { sample: 'co2-at-mauna-loa' } }),
      expect.objectContaining({ n: 'AI linked', u: 'https://dagboard.ai/', p: { provider: 'anthropic' } }),
      expect.objectContaining({ n: 'Prompt sent', u: 'https://dagboard.ai/' }),
    ]);
    expect(events.find(({ n }) => n === 'Prompt sent')).not.toHaveProperty('p');
  });

  it("keep only the referrer's origin, and none of the app's own", async () => {
    Object.defineProperty(document, 'referrer', { value: 'https://www.example.com/search?q=private', configurable: true });
    try {
      await open('/');
      await eventually(() => expect(events.find(({ n }) => n === 'pageview')).toMatchObject({ r: 'https://www.example.com' }));
      Object.defineProperty(document, 'referrer', { value: 'https://dagboard.ai/dagboards/private', configurable: true });
      trackEvent('Prompt sent');
      await eventually(() => expect(events.find(({ n }) => n === 'Prompt sent')).toMatchObject({ r: null }));
    } finally {
      Object.defineProperty(document, 'referrer', { value: '', configurable: true });
    }
  });
});
