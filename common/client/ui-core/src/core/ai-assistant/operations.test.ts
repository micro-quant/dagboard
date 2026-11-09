// The panel's lines for what an answer made: the Input and Viz Bricks the assistant makes,
// which open the dagboard the answer saved, each once, and what the panel opens when an answer lands.
import type { ChatOperationJson } from '@microquant/api-core';
import { describe, expect, it } from 'vitest';

import type { Scope } from '../tenant/scope.ts';
import {
  createdBricks,
  madeOnce,
  operationLine,
  operationToOpen,
  savedDagboards,
} from './operations.ts';

const SCOPE = {
  org: 'local',
  rootOrg: 'local',
  privateBucket: 'mine',
  links: {
    dashboard: (_org: string, bucket: string, id: string) =>
      `/dashboards/${bucket}/${id}`,
    function: ({ bucket, name }: { bucket: string; name: string }) =>
      `/functions/${bucket}/${name}`,
  },
} as unknown as Scope;

const VIZ: ChatOperationJson = {
  type: 'create_widget',
  id: 'visualization/Sales Bars',
};
const INPUT: ChatOperationJson = {
  type: 'create_widget',
  id: 'input/Count / Field',
};
const SAVED: ChatOperationJson = {
  type: 'save_dagboard',
  id: 'mq.dagboard.Dagboard/local/mine/sales',
};
const BRICK: ChatOperationJson = {
  type: 'create_function',
  id: 'mine/double',
};

describe('an Input or Viz Brick made', () => {
  it('is named by its kind and type, and opens the dagboard the answer saved', () => {
    expect(operationLine(VIZ, SCOPE, [VIZ, SAVED])).toEqual({
      text: 'Created the Viz Brick Sales Bars',
      to: '/dashboards/mine/sales',
    });
    // Its type may hold a /
    expect(operationLine(INPUT, SCOPE, [INPUT])).toEqual({
      text: 'Created the Input Brick Count / Field',
    });
  });

  it("says what it is when its id isn't a kind and a type", () => {
    for (const id of ['Sales Bars', 'chart/Sales Bars', 'input/']) {
      expect(
        operationLine({ type: 'create_widget', id }, SCOPE, [SAVED])
      ).toEqual({ text: `Created the widget ${id}` });
    }
  });
});

describe("an answer's operations", () => {
  it('are listed each once, in the order they were first made', () => {
    expect(madeOnce([VIZ, INPUT, VIZ, SAVED, SAVED, BRICK])).toEqual([
      VIZ,
      INPUT,
      SAVED,
      BRICK,
    ]);
  });

  it('open the dagboard saved, else what was made last with a page, which a widget has not', () => {
    expect(operationToOpen([VIZ, SAVED, BRICK])).toBe(SAVED);
    expect(operationToOpen([BRICK, VIZ])).toBe(BRICK);
    expect(operationToOpen([VIZ, INPUT])).toBeUndefined();
  });
});

describe('a brick created', () => {
  it('is named by its id, which the function list reads again', () => {
    expect(createdBricks([SAVED, BRICK, VIZ])).toEqual(['mine/double']);
    expect(createdBricks([SAVED, VIZ])).toEqual([]);
  });
});

describe('a dagboard saved', () => {
  it('is named by its id, and opens in its bucket', () => {
    expect(operationLine(SAVED, SCOPE)).toEqual({
      text: 'Saved the dagboard sales',
      to: '/dashboards/mine/sales',
    });
    expect(savedDagboards([SAVED, BRICK])).toEqual(['mine/sales']);
  });

  it("keeps a published source's bucket, a repo's URI with slashes, whole", () => {
    const published: ChatOperationJson = {
      type: 'save_dagboard',
      id: 'mq.dagboard.Dagboard/local/github.com/acme/rates/Prices',
    };
    expect(operationLine(published, SCOPE)).toEqual({
      text: 'Saved the dagboard Prices',
      to: '/dashboards/github.com/acme/rates/Prices',
    });
    expect(operationLine(VIZ, SCOPE, [VIZ, published]).to).toBe(
      '/dashboards/github.com/acme/rates/Prices'
    );
    expect(savedDagboards([published])).toEqual([
      'github.com/acme/rates/Prices',
    ]);
  });

  it("says what it is when its id doesn't read", () => {
    for (const id of [
      'mq.dagboard.Dagboard/local/sales',
      'mq.dagboard.Dagboard/local//sales',
    ]) {
      expect(operationLine({ type: 'save_dagboard', id }, SCOPE)).toEqual({
        text: `Saved ${id}`,
      });
      expect(savedDagboards([{ type: 'save_dagboard', id }])).toEqual([]);
    }
  });
});
