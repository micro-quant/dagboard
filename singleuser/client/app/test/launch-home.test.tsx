// @vitest-environment jsdom
// The welcome's parts for the public launch: the launch's banner, which shows only on its days, in
// the config's time zone, and only with its page's URL, and whose × keeps it closed; the browser
// note, for Safari's and Firefox's visitors only; what to expect, with Open source and the repo's
// star count once GitHub gives it, which only a release asks for; and the community's links. None
// of the banner, the note or the count shows in the build's copy of the home.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig, LaunchConfig } from '../src/config.ts';
import { BrowserNote, runsCoreOnly } from '../src/home/browser-note.tsx';
import { Community, communityLinks } from '../src/home/community.tsx';
import { asksForStars, fetchStars, repoApiUrl } from '../src/home/github-stars.ts';
import { closedBanner, dayIn, LAUNCH_BANNER_KEY, launchBanner, LaunchBannerNote } from '../src/home/launch-banner.tsx';
import { TrustLine } from '../src/home/trust-line.tsx';
import { PRERENDER } from '../src/prerendering.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REPO = 'https://github.com/example/dagboard';
/** A release build, the only one that asks GitHub for the star count. */
const RELEASE = { build: 'test', schema: 1 };
const HUNT = 'https://www.producthunt.com/posts/example';
const LAUNCH: LaunchConfig = { openSourceDay: '2026-12-01', productHuntDay: '2026-12-02', timeZone: 'America/Los_Angeles' };
const CONFIG: AppConfig = { githubUrl: REPO, launch: { ...LAUNCH, productHuntUrl: HUNT } };

/** The user agents of the browsers the note tells apart. */
const AGENTS = {
  chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  androidChrome: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
  headless: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
  safari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  firefox: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',
};

let root: Root;
let container: HTMLDivElement;

/** The text of what was rendered, without the styles Mantine puts beside it. */
const shown = () => [...container.childNodes].filter((node) => node.nodeName !== 'STYLE').map((node) => node.textContent).join('');

/** Renders `node` in the app's providers, and waits for its effects. */
async function render(node: ReactNode) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const client = new QueryClient();
  await act(async () => root.render(
    <QueryClientProvider client={client}>
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>{node}</MantineEmotionProvider>
      </MantineProvider>
    </QueryClientProvider>,
  ));
}

beforeEach(() => {
  window.matchMedia = vi.fn((query: string) => ({
    matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  }));
});

afterEach(() => {
  if (container !== undefined) {
    act(() => root.unmount());
    container.remove();
  }
  localStorage.clear();
  PRERENDER.active = false;
  vi.unstubAllGlobals();
});

describe("the launch's banner", () => {
  it("names each day in the config's time zone", () => {
    // 07:59 UTC on 1 Dec is still 30 Nov in Los Angeles, and 08:00 UTC is 1 Dec there
    expect(dayIn(new Date('2026-12-01T07:59:00Z'), 'America/Los_Angeles')).toBe('2026-11-30');
    expect(dayIn(new Date('2026-12-01T08:00:00Z'), 'America/Los_Angeles')).toBe('2026-12-01');
    expect(dayIn(new Date('2026-12-01T23:30:00Z'), 'Europe/Paris')).toBe('2026-12-02');
  });

  it("is GitHub's on the open-source day, Product Hunt's the day after, and none before or after", () => {
    expect(launchBanner(new Date('2026-12-01T07:59:00Z'), CONFIG)).toBeUndefined();
    expect(launchBanner(new Date('2026-12-01T08:00:00Z'), CONFIG)).toEqual({ kind: 'open-source', href: REPO });
    expect(launchBanner(new Date('2026-12-02T07:59:00Z'), CONFIG)).toEqual({ kind: 'open-source', href: REPO });
    expect(launchBanner(new Date('2026-12-02T08:00:00Z'), CONFIG)).toEqual({ kind: 'product-hunt', href: HUNT });
    expect(launchBanner(new Date('2026-12-03T07:59:00Z'), CONFIG)).toEqual({ kind: 'product-hunt', href: HUNT });
    expect(launchBanner(new Date('2026-12-03T08:00:00Z'), CONFIG)).toBeUndefined();
    expect(launchBanner(new Date('2027-12-01T12:00:00Z'), CONFIG)).toBeUndefined();
  });

  it('shows no day whose page has no URL, nothing without the launch, and nothing in a time zone the browser lacks', () => {
    expect(launchBanner(new Date('2026-12-02T12:00:00Z'), { githubUrl: REPO, launch: LAUNCH })).toBeUndefined();
    expect(launchBanner(new Date('2026-12-01T12:00:00Z'), { launch: LAUNCH })).toBeUndefined();
    expect(launchBanner(new Date('2026-12-01T12:00:00Z'), { githubUrl: REPO })).toBeUndefined();
    expect(launchBanner(new Date('2026-12-01T12:00:00Z'), { githubUrl: REPO, launch: { ...LAUNCH, timeZone: 'Nowhere/Nothing' } })).toBeUndefined();
  });

  it("links its day's page in a new tab, and its × closes it for good in this browser", async () => {
    await render(<LaunchBannerNote config={CONFIG} now={() => new Date('2026-12-01T18:00:00Z')} />);
    const link = container.querySelector<HTMLAnchorElement>('[data-testid="launch-banner"] a')!;
    expect(link.textContent).toBe("We're open source: star us on GitHub");
    expect(link.getAttribute('href')).toBe(REPO);
    expect(link.target).toBe('_blank');
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')!.click());
    expect(container.querySelector('[data-testid="launch-banner"]')).toBeNull();
    expect(localStorage.getItem(LAUNCH_BANNER_KEY)).toBe('open-source');
    expect(closedBanner('open-source')).toBe(true);
    // The next day's banner is another, which shows
    expect(closedBanner('product-hunt')).toBe(false);
  });

  it("shows Product Hunt's on its day, and nothing once closed, or in the build's copy of the home", async () => {
    await render(<LaunchBannerNote config={CONFIG} now={() => new Date('2026-12-02T18:00:00Z')} />);
    expect(container.querySelector('[data-testid="launch-banner"] a')?.getAttribute('href')).toBe(HUNT);
    expect(shown()).toBe("We're on Product Hunt today");
    act(() => root.unmount());
    container.remove();

    localStorage.setItem(LAUNCH_BANNER_KEY, 'product-hunt');
    await render(<LaunchBannerNote config={CONFIG} now={() => new Date('2026-12-02T18:00:00Z')} />);
    expect(shown()).toBe('');
    act(() => root.unmount());
    container.remove();
    localStorage.clear();

    PRERENDER.active = true;
    await render(<LaunchBannerNote config={CONFIG} now={() => new Date('2026-12-02T18:00:00Z')} />);
    expect(shown()).toBe('');
  });
});

describe('the browser note', () => {
  it("is for Safari's and Firefox's visitors, and every browser on an iPhone or iPad", () => {
    for (const name of ['safari', 'iphoneSafari', 'iphoneChrome', 'firefox', 'androidFirefox'] as const) expect(runsCoreOnly(AGENTS[name]), name).toBe(true);
  });

  it('is not for Chromium-based browsers, nor for jsdom', () => {
    for (const name of ['chrome', 'edge', 'androidChrome', 'samsung', 'headless'] as const) expect(runsCoreOnly(AGENTS[name]), name).toBe(false);
    expect(runsCoreOnly(navigator.userAgent)).toBe(false);
  });

  it('shows in Safari, with a link to the Browsers page, and not in Chrome or the build\'s copy', async () => {
    await render(<BrowserNote userAgent={() => AGENTS.safari} />);
    expect(container.textContent).toContain("Safari and Firefox run the app's core.");
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/docs/browsers/');
    act(() => root.unmount());
    container.remove();

    await render(<BrowserNote userAgent={() => AGENTS.chrome} />);
    expect(shown()).toBe('');
    act(() => root.unmount());
    container.remove();

    PRERENDER.active = true;
    await render(<BrowserNote userAgent={() => AGENTS.firefox} />);
    expect(shown()).toBe('');
  });
});

describe('what to expect', () => {
  it("reads the star count from GitHub's API, and gives none for an error or an odd answer", async () => {
    expect(repoApiUrl(REPO)).toBe('https://api.github.com/repos/example/dagboard');
    expect(repoApiUrl(`${REPO}/`)).toBe('https://api.github.com/repos/example/dagboard');
    expect(repoApiUrl(`${REPO}.git`)).toBe('https://api.github.com/repos/example/dagboard');
    expect(repoApiUrl('https://gitlab.com/example/dagboard')).toBeUndefined();
    expect(repoApiUrl(`${REPO}/issues`)).toBeUndefined();

    const answering = (response: () => Response) => vi.fn(async () => response()) as unknown as typeof fetch;
    expect(await fetchStars('https://api.github.com/repos/example/dagboard', answering(() => Response.json({ stargazers_count: 1234 })))).toBe(1234);
    expect(await fetchStars('x', answering(() => new Response('Not found', { status: 404 })))).toBeNull();
    expect(await fetchStars('x', answering(() => new Response('rate limited', { status: 403 })))).toBeNull();
    expect(await fetchStars('x', answering(() => new Response('{')))).toBeNull();
    expect(await fetchStars('x', answering(() => Response.json({ stargazers_count: '12' })))).toBeNull();
    expect(await fetchStars('x', vi.fn(async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch)).toBeNull();
  });

  it('says it runs in the browser, needs no sign-up, takes your own key, and is open source, with the star count', async () => {
    const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ stargazers_count: 1234 }));
    vi.stubGlobal('fetch', fetcher);
    await render(<TrustLine config={CONFIG} asksStars={asksForStars(RELEASE)} />);
    await vi.waitFor(() => expect(container.querySelector('[data-testid="github-stars"]')).not.toBeNull());
    const items = [...container.querySelectorAll('[data-testid="trust-line"] > li')].map((li) => li.textContent);
    expect(items).toEqual(['Runs in your browser', '·No sign-up needed', '·Your own AI key', '·Open source1.2K1,234 stars on GitHub']);
    const link = container.querySelector<HTMLAnchorElement>('[data-testid="open-source"]')!;
    expect(link.getAttribute('href')).toBe(REPO);
    expect(link.target).toBe('_blank');
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]![0]).toBe('https://api.github.com/repos/example/dagboard');
    expect(fetcher.mock.calls[0]![1]).toEqual({ credentials: 'omit' });
  });

  it("keeps Open source without a count when GitHub doesn't give one, and asks nothing under automation or in the build's copy", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Not found', { status: 404 })));
    await render(<TrustLine config={CONFIG} asksStars={asksForStars(RELEASE)} />);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(container.querySelector('[data-testid="open-source"]')?.textContent).toBe('Open source');
    expect(container.querySelector('[data-testid="github-stars"]')).toBeNull();
    act(() => root.unmount());
    container.remove();

    vi.stubGlobal('fetch', vi.fn());
    vi.stubGlobal('navigator', { ...navigator, userAgent: navigator.userAgent, webdriver: true });
    await render(<TrustLine config={CONFIG} asksStars={asksForStars(RELEASE)} />);
    expect(container.querySelector('[data-testid="open-source"]')).not.toBeNull();
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();

    vi.stubGlobal('fetch', vi.fn());
    PRERENDER.active = true;
    await render(<TrustLine config={CONFIG} asksStars={asksForStars(RELEASE)} />);
    expect(container.querySelector('[data-testid="open-source"]')).not.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('asks for the count only in a release build', () => {
    expect(asksForStars(RELEASE)).toBe(true);
    expect(asksForStars(null)).toBe(false);
    expect(asksForStars()).toBe(false);
  });

  it("doesn't say open source without the repo's URL", async () => {
    vi.stubGlobal('fetch', vi.fn());
    await render(<TrustLine config={{}} asksStars={asksForStars(RELEASE)} />);
    expect(container.querySelectorAll('[data-testid="trust-line"] > li')).toHaveLength(3);
    expect(container.querySelector('[data-testid="open-source"]')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("the community's links", () => {
  it('are GitHub, Discord and the mailing list, those the config has, each in a new tab', async () => {
    expect(communityLinks({}).map(({ title }) => title)).toEqual([]);
    expect(communityLinks({ discordUrl: 'https://discord.gg/x' }).map(({ title }) => title)).toEqual(['Discord']);
    const config = { githubUrl: REPO, discordUrl: 'https://discord.gg/x', mailingListUrl: 'https://example.com/list' };
    await render(<Community config={config} />);
    expect(container.querySelector('h2')?.textContent).toBe('Community');
    expect([...container.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href'), a.target])).toEqual([
      ['GitHub', REPO, '_blank'],
      ['Discord', 'https://discord.gg/x', '_blank'],
      ['Mailing list', 'https://example.com/list', '_blank'],
    ]);
  });

  it('make no section without any', async () => {
    await render(<Community config={{}} />);
    expect(shown()).toBe('');
  });
});
