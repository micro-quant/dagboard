// The brick picker's options: the + menu's Logic Brick and Link Brick each list their own kind,
// and the Link Brick picker offers to make one while the workspace has none of its own. A
// dagboard's picker lists its own source's bricks and the libraries'. A brick in another
// language than Python has its language's badge.
import { MantineProvider } from '@mantine/core';
import type { RuntimeDescriptor } from '@microquant/api-core';
import type { FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import { renderToStaticMarkup } from 'react-dom/server';
import { matching } from '@microquant/ui-kit/core/custom/CustomSelect.tsx';
import { describe, expect, it } from 'vitest';

import type { Scope } from '../../../../core/tenant/scope.ts';
import { brickOptions, bricksFor, isOwnBrick, linkBricksIn } from './Selection.tsx';

const SCOPE: Scope = {
  org: 'local',
  rootOrg: 'local',
  privateBucket: 'mine',
  links: {
    home: () => '/',
    dashboards: () => '/dashboards',
    dashboard: (_org, bucket, dashboardId) => `/dashboards/${bucket}/${dashboardId}`,
    storedDashboard: (_org, bucket, dashboardId) => `/dashboards/${bucket}/${dashboardId}`,
    function: (fnInfo) => `/functions/${fnInfo.bucket}/${fnInfo.name}`,
    pagePath: (pathname) => pathname,
  },
};

const LOGIC: FunctionMetadataJson = { doc: 'Doubles x.' };
const LINK: FunctionMetadataJson = { doc: 'Daily FX rates.', kind: 'link' };

const shown = (items: Record<string, FunctionMetadataJson>, kind?: 'logic' | 'link') =>
  brickOptions(items, SCOPE, kind).map(({ value, label, group }) => ({ value, label, group }));

describe("the brick picker's options", () => {
  const ITEMS = {
    'mine/fx_ts': LINK,
    'mine/double': LOGIC,
    'mine/currencies': LINK,
    'local.lib/examples/feeds.fx': LINK,
  };

  it('list the Logic Bricks alone, with no group, for Logic Brick', () => {
    expect(shown(ITEMS)).toEqual([{ value: 'mine/double', label: 'double', group: undefined }]);
    expect(shown(ITEMS, 'logic')).toEqual(shown(ITEMS));
  });

  it("list the Link Bricks alone, the workspace's and the library's, for Link Brick", () => {
    expect(shown(ITEMS, 'link')).toEqual([
      { value: 'mine/fx_ts', label: 'fx_ts', group: undefined },
      { value: 'mine/currencies', label: 'currencies', group: undefined },
      { value: 'local.lib/examples/feeds.fx', label: 'feeds.fx', group: undefined },
    ]);
  });
});

describe("the brick picker's search", () => {
  const ITEMS = {
    'local.lib/examples/ta.simple_moving_avg': { doc: 'Simple moving average of the prices, over a window.' },
    'local.lib/examples/ta.exponential_moving_avg': { doc: 'Exponential moving average of the prices.' },
    'mine/double': LOGIC,
  };

  it("finds a brick by words that only its doc has, as each option shows its doc", () => {
    const options = brickOptions(ITEMS, SCOPE);
    expect(options.map(({ description }) => description)).toEqual([
      'Simple moving average of the prices, over a window.',
      'Exponential moving average of the prices.',
      'Doubles x.',
    ]);
    expect(matching(options, 'moving average').map(({ label }) => label)).toEqual([
      'ta.simple_moving_avg',
      'ta.exponential_moving_avg',
    ]);
    expect(matching(options, 'window').map(({ label }) => label)).toEqual(['ta.simple_moving_avg']);
    expect(matching(options, 'double').map(({ label }) => label)).toEqual(['double']);
  });
});

describe('the Link Bricks in the list', () => {
  it('say whether the workspace has one of its own and whether a library has one', () => {
    expect(linkBricksIn(undefined, SCOPE)).toEqual({ own: false, library: false });
    expect(linkBricksIn({ 'mine/double': LOGIC }, SCOPE)).toEqual({ own: false, library: false });
    expect(linkBricksIn({ 'local.lib/examples/feeds.fx': LINK }, SCOPE)).toEqual({
      own: false,
      library: true,
    });
    expect(
      linkBricksIn({ 'mine/fx_ts': LINK, 'local.lib/examples/lower': LOGIC }, SCOPE)
    ).toEqual({ own: true, library: false });
  });
});

describe("a dagboard's bricks, where the backend has sources side by side", () => {
  const ITEMS = {
    'mine/double': LOGIC,
    'rates/fx.convert': LOGIC,
    'github.com/acme/fx/fx.convert': LOGIC,
    'local.lib/examples/feeds.fx': LINK,
  };

  it("are its own source's and the libraries', the workspace's in the private bucket", () => {
    expect(Object.keys(bricksFor(ITEMS, SCOPE, 'mine')!)).toEqual(['mine/double', 'local.lib/examples/feeds.fx']);
    expect(Object.keys(bricksFor(ITEMS, SCOPE, 'rates')!)).toEqual(['rates/fx.convert', 'local.lib/examples/feeds.fx']);
    expect(Object.keys(bricksFor(ITEMS, SCOPE, 'github.com/acme/fx')!)).toEqual([
      'github.com/acme/fx/fx.convert',
      'local.lib/examples/feeds.fx',
    ]);
  });

  it('are every brick without sources, as in the multi-user edition', () => {
    expect(bricksFor(ITEMS, SCOPE, undefined)).toBe(ITEMS);
  });

  it("have the bricks of the libraries the scope names short, as the app's libraries' and no source's own", () => {
    const short: Scope = { ...SCOPE, shortLibraries: ['brickutils', 'examples'] };
    const items = { ...ITEMS, 'brickutils/txt.uppercase': LOGIC, 'examples/feeds.rates': LINK };
    expect(Object.keys(bricksFor(items, short, 'mine')!)).toEqual([
      'mine/double', 'local.lib/examples/feeds.fx', 'brickutils/txt.uppercase', 'examples/feeds.rates',
    ]);
    expect(Object.keys(bricksFor(items, short, 'rates')!)).toEqual([
      'rates/fx.convert', 'local.lib/examples/feeds.fx', 'brickutils/txt.uppercase', 'examples/feeds.rates',
    ]);
    expect(isOwnBrick('brickutils/txt.uppercase', 'brickutils', short)).toBe(false);
    expect(isOwnBrick('brickutils/txt.uppercase', 'brickutils', SCOPE)).toBe(true);
    expect(linkBricksIn({ 'examples/feeds.rates': LINK }, short)).toEqual({ own: false, library: true });
  });

  it("show two sources' bricks of the same module path apart, by their source's name", () => {
    const options = brickOptions({ 'rates/fx.convert': LOGIC, 'github.com/acme/fx/fx.convert': LOGIC }, SCOPE);
    expect(options.map(({ value, label }) => ({ value, label }))).toEqual([
      { value: 'rates/fx.convert', label: 'fx.convert' },
      { value: 'github.com/acme/fx/fx.convert', label: 'fx.convert' },
    ]);
  });
});

describe("the picker's language badges", () => {
  const RUNTIMES: RuntimeDescriptor[] = [
    { id: { org: 'acme', bucket: 'lib', name: 'pyodide' }, language: 'python' },
    { id: { org: 'acme', bucket: 'lib', name: 'r' }, language: 'r' },
  ];
  const badges = (metadata: FunctionMetadataJson, runtimes = RUNTIMES) => {
    const [option] = brickOptions({ 'mine/brick': metadata }, SCOPE, 'logic', runtimes);
    const markup = renderToStaticMarkup(<MantineProvider>{option!.rightSection}</MantineProvider>);
    return [...markup.matchAll(/data-testid="brick-language"[^>]*>(?:<[^>]+>)*([^<]*)/g)].map(([, text]) => text);
  };

  it("show R for a brick in R's runtime, and nothing for Python's, or a runtime the catalogue doesn't know", () => {
    expect(badges({ ...LOGIC, runtimeEnvId: { org: 'acme', bucket: 'lib', name: 'r' } })).toEqual(['R']);
    expect(badges({ ...LOGIC, runtimeEnvId: { org: 'acme', bucket: 'lib', name: 'pyodide' } })).toEqual([]);
    expect(badges({ ...LOGIC, runtimeEnvId: { org: 'acme', bucket: 'lib', name: 'r' } }, [])).toEqual([]);
    expect(badges(LOGIC)).toEqual([]);
  });
});
