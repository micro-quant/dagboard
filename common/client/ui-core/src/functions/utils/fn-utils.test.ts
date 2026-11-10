import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import { describe, expect, it } from 'vitest';

import type { Scope } from '../../core/tenant/scope.ts';
import {
  appBrickIds,
  functionIdOf,
  functionInfoOf,
  functionNameToInfo,
  isLibraryBrick,
  isNodeFunctionOfType,
  missingFunctionMessage,
} from './fn-utils.ts';

describe('missingFunctionMessage', () => {
  it("says a library's brick isn't in its library, which may be older, in display names", () => {
    expect(missingFunctionMessage('_root.lib/examples/db.sqlite.query')).toBe(
      'Logic Brick "microquant/examples/db.sqlite.query" isn\'t in its library here, which may be older than this dagboard'
    );
    expect(missingFunctionMessage('acme.shared/examples/upper')).toBe(
      'Logic Brick "acme/shared/examples/upper" isn\'t in its library here, which may be older than this dagboard'
    );
  });

  it('says any other function no longer exists', () => {
    expect(missingFunctionMessage('_private/my.upper')).toBe(
      'Logic Brick "my.upper" no longer exists'
    );
  });

  it("says a brick of a library the scope names short isn't in its library, by the name the app gives it", () => {
    const scope = { shortLibraries: ['examples'] };
    expect(missingFunctionMessage('examples/db.sqlite.query', scope)).toBe(
      'Logic Brick "examples/db.sqlite.query" isn\'t in its library here, which may be older than this dagboard'
    );
    // Without it, the same id is a source's, which was deleted
    expect(missingFunctionMessage('examples/db.sqlite.query')).toBe(
      'Logic Brick "examples/db.sqlite.query" no longer exists'
    );
    expect(missingFunctionMessage('rates/fx.convert', scope)).toBe(
      'Logic Brick "rates/fx.convert" no longer exists'
    );
  });
});

describe("the app's libraries' bricks", () => {
  const SCOPE: Scope = {
    org: 'local',
    rootOrg: 'local',
    privateBucket: 'mine',
    shortLibraries: ['brickutils', 'rexamples'],
    links: {} as Scope['links'],
  };
  const info = (id: string) => functionNameToInfo(id, SCOPE);

  it("are a library's, in either form, and a source's that isn't a library is a source's", () => {
    expect(isLibraryBrick(info('_root.lib/brickutils/txt.uppercase'), SCOPE)).toBe(true);
    expect(isLibraryBrick(info('_root.lib/examples/math.sqrt'), SCOPE)).toBe(true);
    expect(isLibraryBrick(info('brickutils/txt.uppercase'), SCOPE)).toBe(true);
    expect(isLibraryBrick(info('rexamples/ts.stl'), SCOPE)).toBe(true);
    expect(isLibraryBrick(info('rates/fx.convert'), SCOPE)).toBe(false);
    expect(isLibraryBrick(info('mine/double'), SCOPE)).toBe(false);
    // Without short libraries, a short id is a source's
    expect(isLibraryBrick(info('brickutils/txt.uppercase'), { ...SCOPE, shortLibraries: undefined })).toBe(false);
  });

  it("map an earlier release's stored id to the app's, for the libraries named short only", () => {
    const ids = appBrickIds(SCOPE);
    expect(ids.short('_root.lib/brickutils/txt.uppercase')).toBe('brickutils/txt.uppercase');
    expect(ids.short('brickutils/txt.uppercase')).toBe('brickutils/txt.uppercase');
    expect(ids.short('_root.lib/examples/math.sqrt')).toBe('_root.lib/examples/math.sqrt');
    expect(ids.short('mine/double')).toBe('mine/double');
    expect(appBrickIds({}).short('_root.lib/brickutils/txt.uppercase')).toBe('_root.lib/brickutils/txt.uppercase');
  });
});

describe("a source's brick, in the single-user edition", () => {
  const SCOPE: Scope = {
    org: 'local',
    rootOrg: 'local',
    privateBucket: 'mine',
    links: {
      home: () => '/',
      dashboards: () => '/dagboards',
      dashboard: () => '/',
      storedDashboard: () => '/',
      function: () => '/',
      pagePath: (pathname) => pathname,
    },
  };

  it("reads as its source's namespace and module path, a local source's or a published one's", () => {
    expect(functionNameToInfo('rates/fx.convert', SCOPE)).toEqual({
      type: 'source',
      org: 'local',
      bucket: 'rates',
      name: 'fx.convert',
    });
    expect(functionNameToInfo('github.com/acme/rates/fx.convert', SCOPE)).toEqual({
      type: 'source',
      org: 'local',
      bucket: 'github.com/acme/rates',
      name: 'fx.convert',
    });
  });

  it('has its id back, as the other forms do', () => {
    for (const id of [
      'rates/fx.convert',
      'gitlab.com/acme/fx/rates/fx.convert',
      'mine/double',
      'acme.shared/math.sqrt',
    ]) {
      expect(functionIdOf(functionNameToInfo(id, SCOPE), SCOPE)).toBe(id);
    }
  });

  it("isn't any other id", () => {
    for (const id of ['a/b/c', 'Rates/fx.convert', 'github.com//fx.convert', 'rates/']) {
      expect(() => functionNameToInfo(id, SCOPE), id).toThrow('Invalid Logic Brick name format.');
      expect(functionInfoOf(id, SCOPE), id).toBeUndefined();
    }
  });
});

describe('a stored node whose brick id is in none of the forms', () => {
  const SCOPE: Scope = {
    org: 'acme',
    rootOrg: 'acme',
    privateBucket: 'mine',
    links: {
      home: () => '/',
      dashboards: () => '/dashboards',
      dashboard: () => '/',
      storedDashboard: () => '/',
      function: () => '/',
      pagePath: (pathname) => pathname,
    },
  };
  const node = (functionId: string) =>
    ({ type: 'function', functionId, inputs: [], outputs: [] }) as unknown as NodeType;

  it("is of no function type, so the graph and the dagboard's checks show it rather than fail", () => {
    // No slash between the org's bucket and the brick's name
    for (const type of ['private', 'temporary', 'permanent', 'source'] as const) {
      expect(isNodeFunctionOfType(node('acme.shared.symbols.ppi'), type, SCOPE)).toBe(false);
    }
    expect(functionInfoOf('acme.shared.symbols.ppi', SCOPE)).toBeUndefined();
  });

  it('leaves the types of the readable ids as they were', () => {
    expect(isNodeFunctionOfType(node('mine/double'), 'private', SCOPE)).toBe(true);
    expect(isNodeFunctionOfType(node('beta.shared/stats.fit'), 'temporary', SCOPE)).toBe(true);
    expect(isNodeFunctionOfType(node('beta.shared/stats.fit'), 'private', SCOPE)).toBe(false);
  });
});
