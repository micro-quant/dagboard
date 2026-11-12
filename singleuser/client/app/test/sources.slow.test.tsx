// @vitest-environment jsdom
// A repo on GitHub, which a fake of its REST API and raw files serves (sources-fixtures.ts), in one
// long journey on the real backend: opened from a link at /open into its sandbox, which writes
// nothing to the workspace, then trusted and kept with its origin, the commit read. It takes more
// than 5 s on a slow runner, so the slow suite runs it; sources.test.tsx has the other tests of
// sources from outside.
import { click, eventually, find, openApp } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';
import { openLink } from '@microquant/contracts/bundles';
import { describe, expect, it, vi } from 'vitest';
import { ADA, authorsRepo, MAIN, serveGithub } from './sources-fixtures.ts';

// jsdom's page has its own Uint8Array, while TextEncoder, structured clones and MessageChannel give
// Node's, and fflate, which zips bundles, tells a file's bytes from a folder by instanceof. A
// browser has one Uint8Array, so the page gets Node's before the monoserver loads.
vi.hoisted(() => {
  globalThis.Uint8Array = Object.getPrototypeOf(new TextEncoder().encode('')).constructor;
});

describe('a repo on GitHub', () => {
  it('opens from a link in its sandbox, writing nothing to the workspace, and once trusted keeps its origin, the commit read', async () => {
    const asked = serveGithub(await authorsRepo());
    const link = openLink({ source: { kind: 'git', repo: ADA }, dagboard: 'prices' });
    const { router, backend, text } = await openApp(link.slice(link.indexOf('/open')));

    await eventually(() => expect(router.state.location.pathname).toBe('/preview/prices'));
    const banner = await find('[data-testid="sandbox-banner"]');
    expect(banner.textContent).toContain(`prices is from the repo github.com/ada/dagboards at main, commit ${MAIN.slice(0, 7)}.`);
    expect(asked.filter((url) => url.startsWith('https://api.github.com/'))).toHaveLength(3);
    await expect(backend.dagboardRepository.listSummaries('_root')).resolves.toEqual([]);

    await click([...banner.querySelectorAll('button')].find((b) => b.textContent === 'Save a copy…')!);
    await find('.mantine-Modal-title', 'Review and trust github.com/ada/dagboards');
    await click(await find('button', 'Trust and keep'));
    await eventually(() => expect(router.state.location.pathname).toBe('/dagboards/prices'));
    await eventually(() => expect(text()).not.toContain('Reading'));
    await expect(backend.bundles!.source('prices')).resolves.toMatchObject({
      file: 'github.com/ada/dagboards', origin: { kind: 'git', repo: ADA, ref: 'main', commit: MAIN }, changed: [],
    });
  });
});
