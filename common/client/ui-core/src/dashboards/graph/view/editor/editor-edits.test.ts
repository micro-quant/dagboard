// What the graph editor's gestures produce: a moved box's layout, a drawn wire's edge, a clicked
// wire's run details, and the points the + menus open at.
import { describe, expect, it } from 'vitest';

import type { AdditionalNodeProps } from '../../graph-model.ts';
import type { ViewWire } from '../view-types.ts';
import {
  connectionEdge,
  movedBox,
  paneMiddle,
  pointerAt,
  wireInspected,
} from './editor-edits.ts';

const LAYOUT: Record<number, AdditionalNodeProps> = {
  1: {
    position: { x: 0, y: 0 },
    sourcePosition: 'right',
    targetPosition: 'left',
  },
  2: {
    position: { x: 0, y: 240 },
    sourcePosition: 'bottom',
    targetPosition: 'top',
  },
};

const WIRE: ViewWire = {
  id: 'wire',
  source: '1',
  target: '3',
  from: { x: 0, y: 0 },
  to: { x: 10, y: 10 },
  state: 'idle',
};

describe("the graph editor's edits", () => {
  it('moves a box where the user put it, keeping its sides and the other boxes', () => {
    const moved = movedBox(LAYOUT, 2, { x: 48, y: 96 });
    expect(moved).toEqual({
      1: LAYOUT[1],
      2: {
        position: { x: 48, y: 96 },
        sourcePosition: 'bottom',
        targetPosition: 'top',
      },
    });
    expect(moved[1]).toBe(LAYOUT[1]);
    expect(LAYOUT[2]!.position).toEqual({ x: 0, y: 240 });
  });

  it("makes the edge of a wire drawn from an output to an input, by the nodes' ids", () => {
    expect(
      connectionEdge({
        source: '1',
        sourceHandle: 'o0',
        target: '3',
        targetHandle: 'i2',
      })
    ).toEqual({
      sourceNodeId: 1,
      sourceVariableName: 'o0',
      targetNodeId: 3,
      targetVariableName: 'i2',
    });
  });

  it("inspects a wire's two boxes, and its edge where it has one", () => {
    expect(wireInspected(WIRE, undefined)).toEqual({
      sourceNodeId: 1,
      targetNodeId: 3,
    });
    expect(
      wireInspected(WIRE, {
        sourceNodeId: 1,
        sourceVariableName: 'o1',
        targetNodeId: 3,
        targetVariableName: 'i0',
      })
    ).toEqual({
      sourceNodeId: 1,
      targetNodeId: 3,
      edge: { sourceVariableName: 'o1', targetVariableName: 'i0' },
    });
  });

  it("opens the + menu at the click's point in the pane, and in the graph", () => {
    expect(
      pointerAt({ x: 150, y: 90 }, { x: 7, y: 8 }, { left: 100, top: 40 })
    ).toEqual({
      left: 50,
      top: 50,
      position: { x: 7, y: 8 },
    });
    expect(pointerAt({ x: 150, y: 90 }, { x: 7, y: 8 }, undefined)).toEqual({
      left: 150,
      top: 90,
      position: { x: 7, y: 8 },
    });
  });

  it("finds the pane's middle on the screen, or the origin without a pane", () => {
    expect(paneMiddle({ left: 100, top: 40, width: 800, height: 500 })).toEqual(
      {
        x: 500,
        y: 290,
      }
    );
    expect(paneMiddle(undefined)).toEqual({ x: 0, y: 0 });
  });
});
