// @vitest-environment jsdom
// A link with a search value the page can't take, such as one typed or built outside the app, opens
// the page without it, and the address drops it, rather than the error page, which a reload can't
// leave: a dagboard's layout, subdagboard and forced color scheme, and the list's layout.
// A new brick's kind is make.test.tsx's. A subdagboard named by a number-like value, which the
// router reads as a number, is that name.
import { ROOT_ORG } from '@microquant/contracts/names';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { describe, expect, it } from 'vitest';
import { closeApp, eventually, openApp, type OpenApp } from './app.tsx';

// A dagboard with two tabs, as app.test.tsx's
const DAGBOARD = settingsAndLayouts as unknown as DagboardJson;
const PRICES = { org: ROOT_ORG, bucket: '_private', id: 'prices' };

const failed = () => document.body.textContent?.includes('Something went wrong') ?? false;
const search = ({ router }: OpenApp) => new URLSearchParams(router.state.location.searchStr);

async function withPrices() {
  const { backend } = await openApp('/~');
  await backend.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Prices' } });
  closeApp();
}

describe('a search value the page can’t take', () => {
  it.each(['zz', 'XL', '1'])("opens a dagboard with ?layout=%s, in the layout it would choose", async (layout) => {
    await withPrices();
    const app = await openApp(`/dagboards/prices?layout=${layout}`);
    await eventually(() => expect(app.text()).toContain('Upper case'));
    expect(failed()).toBe(false);
    await eventually(() => expect(['xs', 'sm', 'md', 'lg', 'xl', 'report']).toContain(search(app).get('layout')));
  });

  it('opens a dagboard without ?forcedTheme=blue, which leaves the address', async () => {
    await withPrices();
    const app = await openApp('/dagboards/prices?layout=xl&forcedTheme=blue');
    await eventually(() => expect(app.text()).toContain('Upper case'));
    expect(failed()).toBe(false);
    await eventually(() => expect(search(app).has('forcedTheme')).toBe(false));
  });

  it('reads a number-like ?subdag=1 as the subdagboard named 1, and drops ?subdag=true', async () => {
    await withPrices();
    for (const subdag of ['1', 'true']) {
      const app = await openApp(`/dagboards/prices?layout=xl&subdag=${subdag}`);
      await eventually(() => expect(app.text()).toContain('Upper case'));
      expect(failed()).toBe(false);
    }
    const { router } = await openApp('/~');
    const dagboard = Object.values(router.routesById).find((route) => route.id.endsWith('/dagboards/$dashboardId'))!;
    const validate = dagboard.options.validateSearch as (search: Record<string, unknown>) => Record<string, unknown>;
    expect(validate({ subdag: 1 })).toEqual({ subdag: '1' });
    expect(validate({ subdag: 'Prices' })).toEqual({ subdag: 'Prices' });
    expect(validate({ subdag: true })).toEqual({ subdag: undefined });
    expect(validate({})).toEqual({});
  });

  it("opens the dagboards' list with ?layout=phone, and drops it", async () => {
    const app = await openApp('/dagboards?layout=phone');
    await eventually(() => expect(search(app).has('layout')).toBe(false));
    expect(failed()).toBe(false);
    expect(app.router.state.location.pathname).toBe('/dagboards');
  });
});
