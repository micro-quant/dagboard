// @vitest-environment jsdom
// Pro & Enterprise, on the app's harness: Learn more opens it in the app, and it shows
// the tiers beyond free, Individual coming soon and Pro and Enterprise by invitation,
// with no marketplace link while they are, the clouds' marketplaces as coming on a tier
// that's open, no price, sign-up or payment in a build with no sign-in, and "Tell me when
// it's ready" only once the config has a Discord. Compare the tiers scrolls to them, at once
// where the system asks for reduced motion.
import { PAID } from '#paid';
import { describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../src/config.ts';
import { click, eventually, find, openApp } from './app.tsx';

/** The page, without the sidebar. */
const page = () => document.getElementById('pro-title')!.closest<HTMLElement>('.mantine-ScrollArea-root')!;
const tiers = () => [...page().querySelectorAll<HTMLElement>('[data-tier]')];
const textOf = (element: Element | null | undefined) => element?.textContent?.trim();

describe('Pro & Enterprise', () => {
  it('opens from Learn more, with its Upcoming badge, in the app', async () => {
    const { router } = await openApp('/');
    const learnMore = await eventually(() => {
      const found = [...document.querySelectorAll('[data-testid="sidebar"] button')].find((button) => button.textContent?.trim().startsWith('Learn more'));
      expect(found).toBeDefined();
      return found!;
    });
    await click(learnMore);
    const item = await eventually(() => {
      const found = [...document.querySelectorAll('[role="menuitem"]')].find((it) => textOf(it.querySelector('.mantine-Menu-itemLabel')) === 'Pro & Enterprise');
      expect(found).toBeDefined();
      return found!;
    });
    expect(textOf(item.querySelector('.mantine-Menu-itemSection[data-position="right"]'))).toBe('Upcoming');
    expect(item.getAttribute('target')).toBeNull();
    await click(item);
    await eventually(() => expect(router.state.location.pathname).toBe('/pro'));
    const title = await find('h1', 'Intelligible AI Data Apps');
    // Its key word in the logo's teal, as bold as the rest of the title
    expect([...title.querySelectorAll<HTMLElement>('.app-key')].map((key) => [key.textContent, key.style.color, key.style.fontWeight])).toEqual([
      ['Intelligible', 'var(--app-key)', 'inherit'],
    ]);
  });

  it('shows three tiers beyond free, Individual, Pro and Enterprise, in one row, Individual coming soon and the others by invitation', async () => {
    await openApp('/pro');
    await find('#pro-title');
    expect(textOf(document.getElementById('pro-tiers-title'))).toBe('Three ways to use dagboard.ai, beyond free');
    expect(tiers().map((tier) => tier.dataset.tier)).toEqual(['individual', 'pro', 'enterprise']);
    expect(tiers().map((tier) => textOf(tier.querySelector('h3')))).toEqual(['Individual', 'Pro', 'Enterprise']);
    expect(tiers().map((tier) => textOf(tier.querySelector('.mantine-Badge-root')))).toEqual(['Coming soon', 'By invitation', 'By invitation']);
    expect(textOf(document.getElementById('pro-tiers-title')?.nextElementSibling)).toBe(
      'dagboard.ai is free in your browser, with no sign-up. Individual is on its way, and Pro and Enterprise start by invitation: there are no prices yet.',
    );
    // a build with no sign-in has no request
    expect(page().querySelectorAll('[data-testid="tier-request"], [data-testid="tier-request-sign-in"]')).toHaveLength(0);
    expect(new Set(tiers().map((tier) => tier.parentElement)).size).toBe(1);
  });

  it("lists Enterprise's five items beyond Pro's", async () => {
    await openApp('/pro');
    await find('#pro-title');
    const enterprise = tiers().find((tier) => tier.dataset.tier === 'enterprise')!;
    expect(enterprise.textContent).toContain('Everything in Pro, plus:');
    expect(enterprise.querySelectorAll('li')).toHaveLength(5);
  });

  it('names no marketplace while Pro and Enterprise are by invitation', async () => {
    await openApp('/pro');
    await find('#pro-title');
    expect(page().querySelectorAll('[data-marketplaces]')).toHaveLength(0);
  });

  it('offers a tier that opens through Google Cloud Marketplace and AWS Marketplace, as coming', async () => {
    PAID.offers.pro = 'open';
    try {
      await openApp('/pro');
      await find('#pro-title');
      expect(Object.fromEntries(tiers().map((tier) => [tier.dataset.tier, textOf(tier.querySelector('[data-marketplaces]'))]))).toEqual({
        individual: undefined,
        pro: 'Through Google Cloud Marketplace and AWS MarketplaceComing',
        enterprise: undefined,
      });
      expect(tiers().map((tier) => textOf(tier.querySelector('.mantine-Badge-root')))).toEqual(['Coming soon', 'Coming soon', 'By invitation']);
      expect(page().textContent).toContain('Individual is on its way, and Enterprise starts by invitation: there are no prices yet.');
    } finally {
      delete PAID.offers.pro;
    }
  });

  it("has no price, sign-up or payment, links only to the app's home and the config's Discord, and names only its hero picture to screen readers", async () => {
    await openApp('/pro');
    await find('#pro-title');
    expect(page().textContent).not.toMatch(/[$€£¥]\s?\d|\d\s?(USD|EUR|GBP)\b|\bper (month|year|user|seat)\b|\/(mo|month|yr|year)\b/i);
    expect(page().querySelectorAll('form, input, select, textarea')).toHaveLength(0);
    expect([...new Set([...page().querySelectorAll('a')].map((link) => link.getAttribute('href')))].sort()).toEqual(['/', APP_CONFIG.discordUrl]);
    const [hero, ...pictures] = [...page().querySelectorAll('svg[data-picture]')];
    // The hero says what the text beside it doesn't: an image, named for what it shows
    expect(hero!.getAttribute('role')).toBe('img');
    expect(hero!.getAttribute('aria-label')).toBe("Inside a company: its own data, its teams' bricks and dagboards, and its people, with nothing leaving it.");
    expect(hero!.hasAttribute('aria-hidden')).toBe(false);
    // The others, each beside the text it pictures, are hidden from screen readers
    expect(pictures).toHaveLength(6);
    for (const picture of pictures) expect(picture.getAttribute('aria-hidden')).toBe('true');
  });

  it('ends every motion of its pictures within 5 seconds, so none moves on beside the page with no way to pause it', async () => {
    await openApp('/pro');
    await find('#pro-title');
    const picture = page().querySelector<SVGElement>('svg[data-picture]')!;
    const classes = [...picture.classList];
    // The pictures' rules, as the page's styles hold them, in text or in their sheets
    const css = [...document.querySelectorAll('style')]
      .flatMap((style) => [style.textContent ?? '', ...[...(style.sheet?.cssRules ?? [])].map((rule) => rule.cssText)])
      .join('\n');
    const animations = [...css.matchAll(/([^{}]*)\{[^{}]*?animation:\s*([^;}]+)/g)]
      .filter(([, selector]) => classes.some((name) => selector!.includes(`.${name}`)))
      .map(([, , animation]) => animation!.trim());
    // flow, rise, draw, pulse, grow and slide, and the delays of rise's and draw's
    expect(animations.length).toBeGreaterThanOrEqual(6);
    const seconds = (time: string) => (time.endsWith('ms') ? parseFloat(time) / 1000 : parseFloat(time));
    for (const animation of animations) {
      expect(animation).not.toContain('infinite');
      const [duration = 0, delay = 0] = [...animation.matchAll(/(?<![\w.-])(\d*\.?\d+m?s)\b/g)].map(([time]) => seconds(time!));
      const count = Number(/\s(\d+)(?:\s|$)/.exec(` ${animation} `)?.[1] ?? 1);
      expect(delay + duration * count, animation).toBeLessThanOrEqual(5);
    }
  });

  it("opens the config's Discord to say when it's ready, only once the config has one", async () => {
    await openApp('/pro');
    await find('#pro-title');
    const tellMe = [...page().querySelectorAll('a')].filter((link) => link.textContent?.includes("Tell me when it's ready"));
    expect(tellMe.map((link) => [link.getAttribute('href'), link.getAttribute('target')])).toEqual([
      ['https://discord.gg/JAra84ZFuR', '_blank'],
      ['https://discord.gg/JAra84ZFuR', '_blank'],
    ]);

    const discordUrl = APP_CONFIG.discordUrl;
    delete APP_CONFIG.discordUrl;
    try {
      await openApp('/pro');
      await find('#pro-title');
      expect(page().textContent).not.toContain("Tell me when it's ready");
    } finally {
      APP_CONFIG.discordUrl = discordUrl;
    }
  });

  it('scrolls to the tiers from Compare the tiers, smoothly, or at once where the system asks for reduced motion', async () => {
    // How Compare the tiers scrolls the tiers into view, with or without the system's reduce motion
    const scrollsWith = async (reduce: boolean) => {
      window.matchMedia = vi.fn((query: string) => ({
        matches: query.includes('min-width') || (reduce && query.includes('prefers-reduced-motion: reduce')),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
      await openApp('/pro');
      const scrollIntoView = vi.mocked(Element.prototype.scrollIntoView);
      scrollIntoView.mockClear();
      await click(await find('button', 'Compare the tiers'));
      const tiers = document.getElementById('pro-tiers');
      const calls = scrollIntoView.mock.calls.filter((_, i) => scrollIntoView.mock.contexts[i] === tiers);
      return calls;
    };
    expect(await scrollsWith(false)).toEqual([[{ behavior: 'smooth', block: 'start' }]]);
    expect(await scrollsWith(true)).toEqual([[{ behavior: 'auto', block: 'start' }]]);
  });
});
