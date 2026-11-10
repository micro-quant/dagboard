// @vitest-environment jsdom
// A brick node's Code button opens the brick's page with the node's inputs, which the browser
// keeps for that page in IndexedDB. Where the browser refuses the write, as when its storage is
// full, the page opens all the same, with the brick's own inputs, and the app says why.
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadFixture } from '../../functions/input-fixture-cache/utils/input-fixture-db-api.ts';
import type { Scope } from '../../core/tenant/scope.ts';
import { viewFunctionNodeCodeWithInputs } from './viewFunctionNodeCodeWithInputs.ts';

const fixtures = vi.hoisted(() => ({
  put: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
}));
vi.mock('../../functions/input-fixture-cache/models/input-fixture-db.ts', () => ({
  db: { fixtures },
}));
const notifyError = vi.hoisted(() => vi.fn());
vi.mock('@microquant/ui-kit/core/utils/notification-utils.tsx', () => ({
  notifyError,
}));

const SCOPE = {
  org: 'acme',
  rootOrg: 'acme',
  privateBucket: 'home',
  links: { function: () => '/bricks/home/total' },
} as unknown as Scope;

const NODE = { type: 'function', functionId: 'home/total' } as NodeType;
const INPUTS = [{ name: 'n', value: 3 }] as unknown as NamedVariable[];

const quotaExceeded = () =>
  new DOMException('The quota has been exceeded.', 'QuotaExceededError');

let open: ReturnType<typeof vi.fn>;

beforeEach(() => {
  open = vi.fn();
  vi.stubGlobal('open', open);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("a brick node's Code button", () => {
  it("opens the brick's page with the node's inputs", async () => {
    fixtures.put.mockResolvedValue(undefined);

    await viewFunctionNodeCodeWithInputs({
      node: NODE,
      nodeInputValues: INPUTS,
      scope: SCOPE,
    });

    expect(fixtures.put).toHaveBeenCalledWith(
      expect.objectContaining({ functionId: 'home/total', values: INPUTS })
    );
    expect(open).toHaveBeenCalledWith(
      expect.stringMatching(/^\/bricks\/home\/total\?loadData=.+/),
      '_blank'
    );
    expect(notifyError).not.toHaveBeenCalled();
  });

  it("opens the brick's page without them, and says why, where the browser's storage is full", async () => {
    fixtures.put.mockRejectedValue(quotaExceeded());

    await expect(
      viewFunctionNodeCodeWithInputs({
        node: NODE,
        nodeInputValues: INPUTS,
        scope: SCOPE,
      })
    ).resolves.toBeUndefined();

    expect(open).toHaveBeenCalledWith('/bricks/home/total', '_blank');
    expect(notifyError).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining('run out of storage')
    );
  });
});

describe("the brick page's inputs from a node", () => {
  it('are read, even where the browser refuses to mark them as used', async () => {
    fixtures.get.mockResolvedValue({
      functionId: 'home/total',
      hash: 'h',
      timestamp: 0,
      values: INPUTS,
    });
    fixtures.update.mockRejectedValue(quotaExceeded());

    await expect(loadFixture('home/total', 'h')).resolves.toEqual(INPUTS);
  });
});
