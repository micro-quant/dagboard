// @vitest-environment jsdom
// The check of a dagboard's function nodes against their bricks when it opens: which nodes
// are out of sync, with the messages that the node editor's alert and the graph read, and the
// notification that lists them.
import { act, isValidElement } from 'react';
import type { FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import { brickSlots } from '@microquant/model/dashboards/utils/brick-api';
import type { FunctionNode, NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TenantProvider } from '../../core/tenant/TenantProvider.tsx';
import type { Scope } from '../../core/tenant/scope.ts';
import useDashboardStore from '../hooks/useDashboardStore.ts';
import FunctionValidator from './FunctionValidator.tsx';

// The dagboard's state, which the check reads through its context, the bricks the catalogue lists,
// and the edition's run-only bricks
const dagboard = vi.hoisted(() => ({
  state: { nodesById: {}, locked: false } as { nodesById: Record<number, NodeType>; locked: boolean },
  items: undefined as Record<string, FunctionMetadataJson> | undefined,
  // The pinned git bricks the workspace read, by id, undefined while they're read
  pinned: {} as Record<string, FunctionMetadataJson> | undefined,
  asked: [] as string[][],
  // No items without the edition's slot, as in the single-user edition
  runOnly: { items: undefined, isPending: false } as { items?: Record<string, FunctionMetadataJson>; isPending: boolean },
}));
const notifyError = vi.hoisted(() => vi.fn());

vi.mock('../hooks/useAllFunctions.ts', () => ({
  default: () => ({ data: dagboard.items && { items: dagboard.items } }),
}));
vi.mock('../hooks/usePinnedBricks.ts', async (actual) => ({
  ...(await actual<object>()),
  default: (ids: string[]) => {
    dagboard.asked.push(ids);
    return dagboard.pinned;
  },
}));
vi.mock('../hooks/useRunOnlyBricks.ts', () => ({ default: () => dagboard.runOnly }));
vi.mock('../providers/DagboardProvider/DagboardProvider.tsx', () => ({
  useDagboardContext: (selector: (state: unknown) => unknown) => selector(dagboard.state),
}));
vi.mock('@microquant/ui-kit/core/utils/notification-utils.tsx', () => ({ notifyError }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FIT: FunctionMetadataJson = {
  inputs: [
    { name: 'prices', spec: { dataType: { series: { container: 'SERIES', values: 'FLOAT' } } } },
    { name: 'window', spec: { dataType: { scalar: 'INT' }, defaultValue: { scalar: { int: '20' } } } },
  ],
  outputs: [{ name: 'fit', dataType: { series: { container: 'SERIES', values: 'FLOAT' } } }],
};

function node(functionId: string, brick: FunctionMetadataJson = FIT): FunctionNode {
  return { type: 'function', functionId, settings: [], ...brickSlots(brick) };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  root = createRoot(container);
  useDashboardStore.getState().setFunctionErrors({});
  dagboard.state = { nodesById: {}, locked: false };
  dagboard.items = undefined;
  dagboard.pinned = {};
  dagboard.asked = [];
  dagboard.runOnly = { items: undefined, isPending: false };
  notifyError.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
});

const check = (nodesById: Record<number, NodeType>, items: Record<string, FunctionMetadataJson>) => {
  dagboard.state = { ...dagboard.state, nodesById };
  dagboard.items = items;
  act(() => root.render(<FunctionValidator />));
  return useDashboardStore.getState().functionErrors;
};

describe('FunctionValidator', () => {
  it("finds nothing when every brick has its node's API, fixtures and aliases aside", () => {
    const fit = node('_private/fit');
    const kept = {
      ...fit,
      inputs: fit.inputs.map((i) => ({ ...i, fixtureValue: 3 })),
      outputs: fit.outputs.map((o) => ({ ...o, alias: 'fitted' })),
    } as FunctionNode;
    expect(check({ 1: kept }, { '_private/fit': FIT })).toEqual({});
    expect(notifyError).not.toHaveBeenCalled();
  });

  it('says which bricks are missing, or changed their inputs or else their outputs, and notifies once', () => {
    const inputs: FunctionMetadataJson = { ...FIT, inputs: FIT.inputs!.slice(0, 1) };
    const outputs: FunctionMetadataJson = { ...FIT, outputs: [] };
    const both: FunctionMetadataJson = { inputs: [], outputs: [] };
    const nodes = {
      1: node('_private/fit'),
      2: node('_private/inputs'),
      3: node('_private/outputs'),
      4: node('_private/both'),
      5: node('_private/gone'),
    };
    const bricks = {
      '_private/fit': FIT,
      '_private/inputs': inputs,
      '_private/outputs': outputs,
      '_private/both': both,
    };
    const messages = {
      2: 'Logic Brick "inputs" inputs have changed',
      3: 'Logic Brick "outputs" outputs have changed',
      4: 'Logic Brick "both" inputs have changed',
      5: 'Logic Brick "gone" no longer exists',
    };
    expect(check(nodes, bricks)).toEqual(messages);
    // Which of them are missing, which the node editor's alert reads, as the message is translated
    expect(useDashboardStore.getState().missingFunctions).toEqual({ 5: true });
    expect(notifyError).toHaveBeenCalledTimes(1);
    const [title, body] = notifyError.mock.calls[0]!;
    expect(title).toBe('Logic Brick validation');
    expect(isValidElement(body) && (body.props as { errors: string[] }).errors).toEqual(Object.values(messages));
  });

  it("says a missing brick of a library the edition names short isn't in its library, as a stored one's", () => {
    const scope = { org: 'local', rootOrg: 'local', privateBucket: 'mine', shortLibraries: ['examples'], links: {} as Scope['links'] } satisfies Scope;
    dagboard.state = { ...dagboard.state, nodesById: { 1: node('examples/db.sqlite.query'), 2: node('_root.lib/brickutils/gone') } };
    dagboard.items = {};
    act(() => root.render(<TenantProvider scope={scope}><FunctionValidator /></TenantProvider>));
    expect(useDashboardStore.getState().functionErrors).toEqual({
      1: 'Logic Brick "examples/db.sqlite.query" isn\'t in its library here, which may be older than this dagboard',
      2: 'Logic Brick "microquant/brickutils/gone" isn\'t in its library here, which may be older than this dagboard',
    });
  });

  it("doesn't check a locked dagboard from outside, whose bricks the workspace doesn't have yet", () => {
    dagboard.state.locked = true;
    expect(check({ 1: node('_private/gone') }, {})).toEqual({});
    expect(notifyError).not.toHaveBeenCalled();
  });

  it("checks a git brick pinned to a commit, which the list leaves out, by its own metadata, once it's read", () => {
    const PINNED = 'github.com/acme/rates@' + 'd'.repeat(40) + '/fx.fit';
    const GONE = 'github.com/acme/rates@' + 'e'.repeat(40) + '/fx.fit';
    const nodes = { 1: node(PINNED), 2: node(PINNED), 3: node('_private/fit') };
    dagboard.pinned = undefined;
    expect(check(nodes, { '_private/fit': FIT })).toEqual({});
    expect(dagboard.asked.at(-1)).toEqual([PINNED]);
    // The check is memoized, so each dagboard below opens it anew
    const reopen = () => {
      act(() => root.unmount());
      root = createRoot(container);
    };
    reopen();
    dagboard.pinned = { [PINNED]: FIT };
    expect(check(nodes, { '_private/fit': FIT })).toEqual({});
    expect(notifyError).not.toHaveBeenCalled();
    // One the workspace can't read is missing
    reopen();
    expect(check({ ...nodes, 4: node(GONE) }, { '_private/fit': FIT })).toEqual({
      4: 'Logic Brick "github.com/acme/rates@eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee/fx.fit" no longer exists',
    });
  });

  it("checks a run-only brick that the edition lists, which the list leaves out, by its metadata, once they're read", () => {
    const SHARED = 'gamma.models/prod/stats.fit';
    const nodes = { 1: node(SHARED), 2: node('_private/fit') };
    const reopen = () => {
      act(() => root.unmount());
      root = createRoot(container);
    };
    dagboard.runOnly = { isPending: true };
    expect(check(nodes, { '_private/fit': FIT })).toEqual({});
    reopen();
    dagboard.runOnly = { items: { [SHARED]: FIT }, isPending: false };
    expect(check(nodes, { '_private/fit': FIT })).toEqual({});
    expect(notifyError).not.toHaveBeenCalled();
    // One that it doesn't list is missing
    reopen();
    dagboard.runOnly = { items: {}, isPending: false };
    expect(check(nodes, { '_private/fit': FIT })).toEqual({
      1: 'Logic Brick "gamma/models/prod/stats.fit" isn\'t in its library here, which may be older than this dagboard',
    });
  });
});
