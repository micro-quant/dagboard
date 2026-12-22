// @vitest-environment jsdom
// Learn more's pages in the app, on the app's harness: About, Keyboard shortcuts and Licences
// open from Learn more as pages beside the sidebar, in place of dialogs and the raw licenses.txt.
// About has the version and links to the other two; Licences lists licenses.txt's groups and
// entries, opens an entry on its text, and searches them, and credits the charting libraries the build
// ships. one-menu.test.tsx reads the shortcuts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { click, eventually, find, openApp, typeInto } from './app.tsx';

const RULE = '-'.repeat(80);
const heading = (title: string) => ['='.repeat(80), title, '='.repeat(80)];
const LICENSES = [
  'dagboard.ai ships the third-party software below, under these licences.',
  '',
  ...heading('npm packages'),
  '',
  ...[RULE, 'react 18.3.1', 'License: MIT', RULE, 'MIT License, for React.', ''],
  ...[RULE, 'zustand 5.0.3', 'License: MIT', RULE, 'MIT License, for zustand.', ''],
  ...heading('Python'),
  '',
  ...[RULE, 'pandas 2.2.3', 'License: BSD-3-Clause', RULE, 'BSD 3-Clause License, for pandas.', ''],
].join('\n');

const textOf = (element: Element | null | undefined) => element?.textContent?.trim();

/** Answers licenses.txt with `answer`, and leaves the app's other requests as they are. */
function fakeLicenses(answer: () => Response) {
  const fetchFirst = globalThis.fetch;
  const fetched = vi.fn((input: RequestInfo | URL, init?: RequestInit) => (input === '/licenses.txt' ? Promise.resolve(answer()) : fetchFirst(input, init)));
  vi.stubGlobal('fetch', fetched);
  return fetched;
}

/** Opens Learn more's item `title` from the sidebar. */
async function fromLearnMore(title: string): Promise<void> {
  const learnMore = await eventually(() => {
    const found = [...document.querySelectorAll('[data-testid="sidebar"] button')].find((button) => textOf(button)?.startsWith('Learn more'));
    expect(found).toBeDefined();
    return found!;
  });
  await click(learnMore);
  const item = await eventually(() => {
    const found = [...document.querySelectorAll('[role="menuitem"]')].find((it) => textOf(it.querySelector('.mantine-Menu-itemLabel')) === title);
    expect(found).toBeDefined();
    return found!;
  });
  expect(item.getAttribute('target')).toBeNull();
  await click(item);
}

afterEach(() => vi.unstubAllGlobals());

describe("Learn more's pages", () => {
  it('opens About as a page, with the version, and its links to the docs, the shortcuts and the licences', async () => {
    const { router } = await openApp('/~');
    await fromLearnMore('About dagboard.ai');
    await eventually(() => expect(router.state.location.pathname).toBe('/about'));
    await find('#about-title', 'About dagboard.ai');
    expect(textOf(await find('[data-testid="about-version"]'))).toMatch(/^Version \S+/);
    // The logo has a height of its own, as the page has no header, whose height it would take
    const logo = document.querySelector<HTMLImageElement>('[aria-labelledby="about-title"] img')!;
    expect(logo.alt).toBe('dagboard.ai');
    expect(logo.style.height).not.toBe('');
    expect(logo.style.height).not.toContain('--app-shell-header-height');
    expect(document.querySelector('.mantine-Modal-content')).toBeNull();
    const links = [...document.querySelectorAll('[aria-labelledby="about-title"] a')].map((link) => [textOf(link), link.getAttribute('href')]);
    expect(links).toEqual([
      // Its cards, each a link named by its title alone, the docs the site's pages
      ['Docs', '/docs/'],
      ['Keyboard shortcuts', '/shortcuts'],
      ['Third-party licences', '/licences'],
      // The legal documents at its foot, the site's pages
      ['Terms of Service', '/legal/terms/'],
      ['Privacy Policy', '/legal/privacy/'],
      ['Cookie Policy', '/legal/cookies/'],
      ['Disclaimer', '/legal/disclaimer/'],
    ]);
  });

  it('opens Keyboard shortcuts as a page, which one-menu.test.tsx reads', async () => {
    const { router } = await openApp('/~');
    await fromLearnMore('Keyboard shortcuts');
    await eventually(() => expect(router.state.location.pathname).toBe('/shortcuts'));
    await find('#shortcuts-title', 'Keyboard shortcuts');
    expect(document.querySelector('.mantine-Modal-content')).toBeNull();
  });

  it("opens Licences as a page, with licenses.txt's groups, an entry's text once it's opened, and a search", async () => {
    const fetched = fakeLicenses(() => new Response(LICENSES));
    const { router } = await openApp('/~');
    await fromLearnMore('Licences');
    await eventually(() => expect(router.state.location.pathname).toBe('/licences'));
    await find('#licences-title', 'Third-party licences');
    expect(fetched.mock.calls.map(([input]) => input)).toContain('/licenses.txt');

    const groups = () => [...document.querySelectorAll('[data-testid="licence-group"]')].map((group) => textOf(group.querySelector('h2')));
    const entries = () => [...document.querySelectorAll('[data-testid="licence"] button')].map((button) => textOf(button.querySelector('p')));
    await eventually(() => expect(groups()).toEqual(['npm packages2', 'Python1']));
    expect(entries()).toEqual(['react 18.3.1', 'zustand 5.0.3', 'pandas 2.2.3']);
    expect(document.body.textContent).toContain('dagboard.ai ships the third-party software below');
    // No charting library ships, so none is credited
    expect(document.querySelector('[data-testid="licences-charting"]')).toBeNull();
    // Its text only once it's opened
    expect(document.body.textContent).not.toContain('MIT License, for zustand.');
    await click((await find('[data-testid="licence"] button p', 'zustand 5.0.3')).closest('button')!);
    await eventually(() => expect(document.body.textContent).toContain('MIT License, for zustand.'));

    // The status region a search's no-match line goes in is there, empty, before it's needed
    const status = document.querySelector('[data-testid="licences-search-status"]');
    expect(status?.getAttribute('role')).toBe('status');
    expect(status?.textContent).toBe('');
    await typeInto(await find<HTMLInputElement>('[data-testid="licences-search"]'), 'bsd');
    await eventually(() => expect(entries()).toEqual(['pandas 2.2.3']));
    expect(groups()).toEqual(['Python1']);
    await typeInto(await find<HTMLInputElement>('[data-testid="licences-search"]'), 'gpl');
    await find('[aria-labelledby="licences-title"] p', 'No licence matches "gpl".');
    expect(document.querySelector('[data-testid="licences-search-status"]')?.textContent).toBe('No licence matches "gpl".');
  });

  it("credits the charting libraries the build ships at the top, with TradingView's notice and a link to it, as its licence asks", async () => {
    const charting = [RULE, 'lightweight-charts 5.2.1', 'License: Apache-2.0', RULE, 'Apache License', '', ''].join('\n');
    fakeLicenses(() => new Response(LICENSES.replace(`${RULE}\nzustand`, `${charting}${RULE}\nzustand`)));
    await openApp('/licences');
    const section = await find('[data-testid="licences-charting"]');
    expect(textOf(section.querySelector('h2'))).toBe('Third-party charting');
    // Before the groups
    expect(section.compareDocumentPosition(document.querySelector('[data-testid="licence-group"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(section.textContent).toContain('TradingView Lightweight Charts™ Copyright (c) 2025 TradingView, Inc.');
    await eventually(() => expect(document.querySelectorAll('[data-testid="licence"]')).toHaveLength(4));
    expect([...section.querySelectorAll('a')].map((link) => [textOf(link), link.getAttribute('href')])).toEqual([['TradingView Lightweight Charts™', 'https://www.tradingview.com/']]);
  });

  it("says so when licenses.txt can't be read, with a link to it", async () => {
    fakeLicenses(() => new Response('', { status: 404, statusText: 'Not Found' }));
    await openApp('/licences');
    await find('[aria-labelledby="licences-title"] .mantine-Alert-title', "The licences couldn't be read");
    expect(document.querySelector('[aria-labelledby="licences-title"] .mantine-Alert-root a')?.getAttribute('href')).toBe('/licenses.txt');
  });
});
