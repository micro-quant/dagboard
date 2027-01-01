// @vitest-environment jsdom
// microQuant's legal documents in the app, on the app's harness: they're the dagboard.ai
// site's pages, which the app's release carries, so Learn more's Terms of Service and
// Privacy Policy, About's foot and Settings → Privacy load them at /legal/<path>/, in this tab,
// and the app's router has no page of them. The shell's own legal page is tested in app-shell
// (routes/LegalRoute.test.tsx). legal.test.ts holds the documents to the site's.
import { describe, expect, it } from 'vitest';
import { LEGAL } from '../src/legal.ts';
import { click, eventually, find, openApp, openSettingsFromSidebar } from './app.tsx';

const textOf = (element: Element | null | undefined) => element?.textContent?.trim();

/** Learn more's item `title`, from the sidebar. */
async function inLearnMore(title: string): Promise<Element> {
  await click(await find('[data-testid="sidebar"] button', 'Learn more'));
  return eventually(() => {
    const found = [...document.querySelectorAll('[role="menuitem"]')].find((it) => textOf(it.querySelector('.mantine-Menu-itemLabel')) === title);
    expect(found).toBeDefined();
    return found!;
  });
}

describe('a legal document', () => {
  it.each([
    ['Terms of Service', 'terms'],
    ['Privacy Policy', 'privacy'],
  ])("loads the site's page from Learn more's %s, in this tab", async (title, path) => {
    const { router, loaded } = await openApp('/~');
    const item = await inLearnMore(title);
    expect(item.getAttribute('href')).toBe(`/legal/${path}/`);
    expect(item.getAttribute('target')).toBeNull();
    await click(item);
    await eventually(() => expect(loaded).toEqual([`/legal/${path}/`]));
    expect(router.state.location.pathname).toBe('/~');
  });

  it("is a link to the site's page at About's foot, each", async () => {
    const { loaded } = await openApp('/about');
    await find('#about-title');
    const links = [...document.querySelectorAll('article nav[aria-label="Legal"] a')];
    expect(links.map((link) => [textOf(link), link.getAttribute('href')])).toEqual(LEGAL.map(({ path, title }) => [title, `/legal/${path}/`]));
    await click(links.at(-1)!);
    await eventually(() => expect(loaded).toEqual([`/legal/${LEGAL.at(-1)!.path}/`]));
  });

  it("loads the site's page from Settings → Privacy, in this tab", async () => {
    const { loaded } = await openApp('/~');
    await openSettingsFromSidebar('privacy');
    const link = await find('[data-testid="settings-section"] a', 'Privacy Policy');
    expect(link.getAttribute('href')).toBe('/legal/privacy/');
    expect(link.getAttribute('target')).toBeNull();
    await click(link);
    await eventually(() => expect(loaded).toEqual(['/legal/privacy/']));
  });

  it.each(['/legal/terms', '/legal/privacy/'])("isn't the app's page: %s is the site's", async (path) => {
    const { router } = await openApp(path);
    await find('h1', 'Page not found');
    expect(router.state.matches.map(({ routeId }) => routeId).filter((id) => id.includes('legal'))).toEqual([]);
  });
});
