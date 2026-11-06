// What Replace brick… offers in place of a node's brick: the brick in its library's other
// environments, the user's own copy of a library's brick, and every other brick of its kind, ranked by how
// many of the node's slots map; and View changes' line diff.
import type { FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import { describe, expect, it } from 'vitest';

import type { RunOnlyBricks } from '../../../../core/layouts/main-layout/shell-slots/run-only-bricks.ts';
import type { Scope } from '../../../../core/tenant/scope.ts';
import { linesUp } from '../FunctionSyncAlert.tsx';
import { functionNodeOf } from '../function/Selection.tsx';
import { lineDiff, MAX_DIFF_LINES } from './line-diff.ts';
import { replaceOptions } from './replace-options.ts';

const SCOPE: Scope = {
  org: 'local',
  rootOrg: 'local',
  privateBucket: 'mine',
  links: {
    home: () => '/',
    dashboards: () => '/dashboards',
    dashboard: (_org, bucket, dashboardId) =>
      `/dashboards/${bucket}/${dashboardId}`,
    storedDashboard: (_org, bucket, dashboardId) =>
      `/dashboards/${bucket}/${dashboardId}`,
    function: (fnInfo) => `/functions/${fnInfo.bucket}/${fnInfo.name}`,
    pagePath: (pathname) => pathname,
  },
};

const FLOATS = { series: { container: 'SERIES', values: 'FLOAT' } } as const;
const INT = { scalar: 'INT' } as const;
const brick = (
  inputs: Record<string, object>,
  outputs: Record<string, object> = { '': FLOATS },
  kind?: 'link'
): FunctionMetadataJson =>
  ({
    doc: '',
    inputs: Object.entries(inputs).map(([name, dataType]) => ({
      name,
      spec: { dataType },
    })),
    outputs: Object.entries(outputs).map(([name, dataType]) => ({
      name,
      dataType,
    })),
    ...(kind && { kind }),
  }) as FunctionMetadataJson;

// `stats.fit` takes prices and a window; `next` renamed prices to series. A `vNN` sub-package is
// another brick, not a version
const FIT = brick({ prices: FLOATS, window: INT });
const ITEMS: Record<string, FunctionMetadataJson> = {
  'local.lib/examples/stats.fit': FIT,
  'local.lib/next/stats.fit': brick({ series: FLOATS, window: INT }),
  'local.lib/examples/v02.stats.fit': brick({ series: FLOATS }),
  'local.lib/older/stats.fit': FIT,
  'mine/stats.fit': FIT,
  'mine/zscore': brick({ prices: FLOATS }),
  'mine/label': brick(
    { text: { scalar: 'STRING' } },
    { '': { scalar: 'STRING' } }
  ),
  'mine/fx': brick({ prices: FLOATS, window: INT }, undefined, 'link'),
};
const NODE = functionNodeOf('local.lib/examples/stats.fit', FIT);

describe("Replace brick…'s options", () => {
  const options = replaceOptions(NODE, ITEMS, SCOPE);
  const ids = (list: { id: string }[]) => list.map(({ id }) => id);

  it("lists the same path in the library's other environments as the brick's other versions", () => {
    expect(ids(options.versions)).toEqual([
      'local.lib/next/stats.fit',
      'local.lib/older/stats.fit',
    ]);
  });

  it("offers the user's own brick of the same path for a library's", () => {
    expect(ids(options.own)).toEqual(['mine/stats.fit']);
  });

  it('ranks every other brick of its kind by how many slots map, and leaves out the brick itself and Link Bricks', () => {
    expect(
      options.others.map(({ id, mapped, slots }) => ({ id, mapped, slots }))
    ).toEqual([
      { id: 'local.lib/examples/v02.stats.fit', mapped: 2, slots: 3 },
      { id: 'mine/zscore', mapped: 2, slots: 3 },
      { id: 'mine/label', mapped: 0, slots: 3 },
    ]);
  });

  it("gives each option the node it would put in the brick's place", () => {
    expect(options.versions[0]!.node).toMatchObject({
      functionId: 'local.lib/next/stats.fit',
      inputs: [{ name: 'series' }, { name: 'window' }],
    });
    expect(options.versions[0]!.mapped).toBe(3);
  });

  it("offers a vNN sub-package's brick no versions, and an own brick no versions or own copy", () => {
    const v02 = functionNodeOf(
      'local.lib/examples/v02.stats.fit',
      ITEMS['local.lib/examples/v02.stats.fit']!
    );
    expect(ids(replaceOptions(v02, ITEMS, SCOPE).versions)).toEqual([]);
    const own = replaceOptions(
      functionNodeOf('mine/stats.fit', FIT),
      ITEMS,
      SCOPE
    );
    expect(own.own).toEqual([]);
    expect(ids(own.versions)).toEqual([]);
  });
});

describe("Replace brick…'s options for a brick of a library the scope names short", () => {
  const SHORT: Scope = { ...SCOPE, shortLibraries: ['examples'] };
  const items: Record<string, FunctionMetadataJson> = {
    'examples/stats.fit': FIT,
    'rates/stats.fit': FIT,
    'mine/stats.fit': FIT,
  };
  const ids = (list: { id: string }[]) => list.map(({ id }) => id);

  it("offers the user's own brick of the same path, as for a library's stored id, and a source's as another", () => {
    const options = replaceOptions(functionNodeOf('examples/stats.fit', FIT), items, SHORT);
    expect(ids(options.own)).toEqual(['rates/stats.fit', 'mine/stats.fit']);
    expect(ids(options.versions)).toEqual([]);
  });

  it("offers no own copy for a source's brick, which isn't a library's", () => {
    const options = replaceOptions(functionNodeOf('examples/stats.fit', FIT), items, SCOPE);
    expect(options.own).toEqual([]);
  });
});

describe("Replace brick…'s options with run-only bricks", () => {
  // The edition's run-only bricks are those of the bucket `lent`: the user may run the ones it
  // lists, and not the others of the listing
  const LENT: RunOnlyBricks = {
    list: async () => ({ items: {} }),
    isRunOnly: (id) => id.startsWith('local.lent/'),
    noCopy: (id) => `No copy of ${id}`,
    noChanges: (id) => `No code of ${id}`,
  };
  const LISTED: Record<string, FunctionMetadataJson> = {
    'local.lib/examples/stats.fit': FIT,
    'mine/stats.fit': FIT,
    'local.lent/unlisted/stats.fit': FIT,
  };
  const RUN_ONLY: Record<string, FunctionMetadataJson> = {
    'local.lent/prod/stats.fit': FIT,
    'local.lent/staging/stats.fit': FIT,
    'local.lent/stats.fit': FIT,
  };
  const ids = (list: { id: string }[]) => list.map(({ id }) => id);

  it('offers the run-only bricks the edition lists, and not the others, and none of them as the user\'s own copy', () => {
    const options = replaceOptions(
      functionNodeOf('local.lib/examples/stats.fit', FIT),
      LISTED,
      SCOPE,
      { slot: LENT, items: RUN_ONLY }
    );
    expect(ids(options.own)).toEqual(['mine/stats.fit']);
    expect(ids(options.others)).toEqual([
      'local.lent/prod/stats.fit',
      'local.lent/staging/stats.fit',
      'local.lent/stats.fit',
    ]);
    expect(options.noCopy).toBeUndefined();
  });

  it("says why there's no copy to make of a run-only node's brick, and offers its other versions", () => {
    const options = replaceOptions(
      functionNodeOf('local.lent/prod/stats.fit', FIT),
      LISTED,
      SCOPE,
      { slot: LENT, items: RUN_ONLY }
    );
    expect(options.noCopy).toBe('No copy of local.lent/prod/stats.fit');
    expect(ids(options.versions)).toEqual(['local.lent/staging/stats.fit']);
    expect(ids(options.own)).toEqual(['mine/stats.fit']);
  });

  it('offers every brick of the listing, with no line on copies, without run-only bricks', () => {
    const options = replaceOptions(
      functionNodeOf('local.lib/examples/stats.fit', FIT),
      LISTED,
      SCOPE
    );
    expect(ids(options.others)).toEqual(['local.lent/unlisted/stats.fit']);
    expect(options.noCopy).toBeUndefined();
  });
});

describe("View changes' line diff", () => {
  it("marks the lines only the old brick has with -, the new one's with +, and the common ones with two spaces", () => {
    expect(
      lineDiff(
        'def fit(prices):\n    return prices\n',
        'def fit(series):\n    return series\n'
      )
    ).toBe(
      [
        '- def fit(prices):',
        '-     return prices',
        '+ def fit(series):',
        '+     return series',
        '  ',
      ].join('\n')
    );
    expect(lineDiff('a\nb\nc', 'a\nc\nd')).toBe(
      ['  a', '- b', '  c', '+ d'].join('\n')
    );
  });

  it("doesn't compare code longer than it can", () => {
    expect(lineDiff('x\n'.repeat(MAX_DIFF_LINES + 1), 'y')).toBeUndefined();
  });
});

describe("the out-of-sync fix's check", () => {
  it('lines up where each slot keeps its name and type, whatever the brick adds', () => {
    const more = functionNodeOf(
      'x',
      brick({ prices: FLOATS, window: INT, ddof: INT })
    );
    expect(linesUp(NODE, more)).toBe(true);
    expect(
      linesUp(NODE, functionNodeOf('x', brick({ series: FLOATS, window: INT })))
    ).toBe(false);
    expect(
      linesUp(
        NODE,
        functionNodeOf('x', brick({ prices: FLOATS, window: FLOATS }))
      )
    ).toBe(false);
  });
});
