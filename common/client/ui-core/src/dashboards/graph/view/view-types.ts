// The shapes that our own graph view takes and gives: its boxes, wires and handles, the wires drawn
// by hand, its controls, and what the graph calls on it.
import type {
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react';

import type { WireState } from '../wire-state.ts';
import type { Point, Rect, Viewport } from './geometry.ts';

export interface ViewBox {
  id: string;
  rect: Rect;
  /** Its colour in the minimap */
  color: string;
}

export interface ViewWire {
  id: string;
  source: string;
  target: string;
  /** Where it leaves its source and meets its target, in the flow */
  from: Point;
  to: Point;
  state: WireState;
  /** What it connects, which names it for screen readers, such as "Prices close → Chart y" */
  label?: string;
}

/** A box's handle, where its wires meet it: its slot's, and its place from the box's top left */
export interface ViewHandle {
  slot: string;
  type: 'source' | 'target';
  x: number;
  y: number;
}

/** What the view measures of a box that draws at its own size: its size and its handles */
export interface BoxMeasure {
  width: number;
  height: number;
  handles: ViewHandle[];
}

/** The handle a wire drawn by hand starts at: an output's (`source`) or an input's (`target`) */
export interface ConnectionStart {
  box: string;
  slot: string;
  type: 'source' | 'target';
}

/** A wire drawn by hand, from an output's handle to an input's */
export interface ViewConnection {
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
}

/** The wire being drawn, from the handle it starts at to the pointer, in the flow */
export interface DrawnWire {
  start: ConnectionStart;
  from: Point;
  to: Point;
}

/**
 * What a box's element gets from the view: its focus, its keys and its clicks. The handlers are the
 * same for every box and every render, so a memoized box renders again only as its tab stop moves.
 */
export interface BoxProps {
  role: 'button' | 'group';
  tabIndex: number;
  'data-box-id': string;
  /** The keys that move the box, where boxes move */
  'aria-keyshortcuts'?: string;
  /** How to move the box, where boxes move */
  'aria-description'?: string;
  onClick: (event: ReactMouseEvent<HTMLElement>) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  onFocus: (event: ReactFocusEvent<HTMLElement>) => void;
}

export interface FitOptions {
  /** The pane's width to fit in, from its left, where something covers its right */
  width?: number;
  padding?: number;
  duration?: number;
}

/**
 * One of the view's own controls, which its zoom bar shows after zoom and fit: a button, or
 * an item of the bar's ⋯ menu where there's more than one
 */
export interface GraphControl {
  label: string;
  /** Its tooltip, and its text in the menu, where it isn't its name: what a click does */
  title?: string;
  icon: string;
  onClick: () => void;
  /** Whether it's on, for a control that turns something on and off */
  pressed?: boolean;
  'data-tour'?: string;
}

/** What the graph does with the view, as React Flow's instance does */
export interface GraphViewHandle {
  getViewport(): Viewport;
  setViewport(viewport: Viewport, options?: { duration?: number }): void;
  /** Fits `bounds`, of the flow, in the pane */
  fitBounds(bounds: Rect, options?: FitOptions): void;
  /** Fits the whole graph, as the view does when it opens */
  fitView(): void;
  /** The point of the flow under a point on the screen */
  screenToFlow(point: Point): Point;
}
