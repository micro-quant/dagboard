import { PRIVATE_BUCKET, ROOT_ORG } from '@microquant/contracts/names';
import type { Source } from '@microquant/contracts/sources';
import type { Scope } from '@microquant/ui-core/core/tenant/scope.ts';
import { describe, expect, it } from 'vitest';
import { listedPlaces } from './listed-places.ts';

const links = {} as Scope['links'];

/** A sub-org's scope, whose lists hold its own dagboards and bricks and the private bucket's. */
const SUB_ORG: Scope = { org: 'beta', rootOrg: 'acme', privateBucket: 'home', listing: 'beta', links };

/** The one org of an edition with sources, the root org, whose lists hold the sources' dagboards and bricks too. */
const ONE_ORG: Scope = { org: ROOT_ORG, rootOrg: ROOT_ORG, privateBucket: PRIVATE_BUCKET, links };

const source = (namespace: string, error?: string): Source => ({
  namespace,
  kind: namespace === 'workspace' ? 'browser' : 'cloud',
  title: namespace,
  access: 'read-write',
  library: namespace,
  published: false,
  status: { writable: error === undefined, ...(error !== undefined && { error }) },
});

describe('listedPlaces', () => {
  it("looks in the org the user works in and in the private bucket, and not in another org's buckets", () => {
    const { dagboard, brick } = listedPlaces(SUB_ORG, undefined);
    expect(dagboard('dashboard:beta.shared.Rates')).toBe(true);
    expect(dagboard('dashboard:acme.home.Mine')).toBe(true);
    expect(dagboard('dashboard:acme.shared.Prices')).toBe(false);
    expect(dagboard('dashboard:gamma.home.Plan')).toBe(false);
    // An org whose name starts with the open one's is another org
    expect(dagboard('dashboard:betamax.shared.Rates')).toBe(false);

    expect(brick('beta.shared/fx')).toBe(true);
    expect(brick('beta.shared/v1/fx')).toBe(true);
    expect(brick('home/double')).toBe(true);
    expect(brick('acme.home/double')).toBe(true);
    expect(brick('acme.shared/upper')).toBe(false);
    expect(brick('acme.lib/v1/upper')).toBe(false);
  });

  it("leaves out the sources that the app can't read now, and looks in those it can read and in the buckets no source has", () => {
    const sources = [source('workspace'), source('rates'), source('drive', "The drive isn't signed in")];
    const { dagboard, brick } = listedPlaces(ONE_ORG, sources);
    expect(dagboard('dashboard:_root._private.Mine')).toBe(true);
    expect(dagboard('dashboard:_root.rates.FX')).toBe(true);
    expect(dagboard('dashboard:_root.drive.Plan')).toBe(false);
    // Such as a removed source's, whose dagboards are gone with it
    expect(dagboard('dashboard:_root.removed.Old')).toBe(true);

    expect(brick('_private/double')).toBe(true);
    expect(brick('_root.lib/brickutils/txt.upper')).toBe(true);
    expect(brick('rates/fx.convert')).toBe(true);
    expect(brick('drive/plan.make')).toBe(false);
    expect(brick('removed/old')).toBe(true);
  });

  it("leaves out a published source's bricks, whose namespace has slashes, while the app can't read it", () => {
    const sources = [source('workspace'), source('github.com/ada/rates', 'Not found')];
    const { dagboard, brick } = listedPlaces(ONE_ORG, sources);
    expect(dagboard('dashboard:_root.github.com/ada/rates.FX')).toBe(false);
    expect(brick('github.com/ada/rates/fx.convert')).toBe(false);
    expect(brick('github.com/ada/other/fx.convert')).toBe(true);
  });

  it("leaves out the bricks of every library a default source holds while the app can't read it, and looks at them once it can", () => {
    const samples = (error?: string): Source => ({
      ...source('examples', error),
      kind: 'git',
      default: true,
      title: 'Samples',
      access: 'read-only',
      libraries: ['examples', 'rexamples'],
    });
    const unread = listedPlaces(ONE_ORG, [source('workspace'), samples("github.com/micro-quant/samples isn't public, or isn't there")]);
    expect(unread.brick('examples/math.sqrt')).toBe(false);
    expect(unread.brick('rexamples/ts.stl')).toBe(false);
    expect(unread.dagboard('dashboard:_root.examples.Roots')).toBe(false);
    expect(unread.brick('brickutils/txt.upper')).toBe(true);

    const read = listedPlaces(ONE_ORG, [source('workspace'), samples()]);
    expect(read.brick('examples/math.sqrt')).toBe(true);
    expect(read.brick('rexamples/ts.stl')).toBe(true);
  });

  it("leaves out the private bucket where the browser workspace's status says the app can't read it", () => {
    const { dagboard, brick } = listedPlaces(ONE_ORG, [source('workspace', 'The folder is gone')]);
    expect(dagboard('dashboard:_root._private.Mine')).toBe(false);
    expect(brick('_private/double')).toBe(false);
    expect(brick('_root.lib/brickutils/txt.upper')).toBe(true);
  });
});
