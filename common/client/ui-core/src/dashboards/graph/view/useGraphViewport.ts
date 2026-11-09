// Our own graph view's viewport: d3-zoom on its pane, which pans and zooms it, the pane's size,
// fitting the graph, and the moves of the zoom bar, the keys and the minimap. Each move draws
// without React: the layer's transform and the background's lines, and it tells its listeners,
// such as the minimap and the zoom bar. Its parts are in viewport/: d3-zoom on the pane, the pane's
// size, the eased moves and the viewer's moves.
import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ForwardedRef,
  type RefObject,
} from 'react';
import { zoomIdentity } from 'd3-zoom';

import {
  boundsOf,
  FIT_MAX_ZOOM,
  FIT_PADDING,
  LINE_GAP,
  MIN_ZOOM,
  panToShow,
  sameViewport,
  screenToFlow,
  viewportForBounds,
  type Point,
  type Rect,
  type Viewport,
} from './geometry.ts';
import { useLatest } from './useLatest.ts';
import type { FitOptions, GraphViewHandle, ViewBox } from './view-types.ts';
import { animateViewport } from './viewport/animation.ts';
import { observePaneSize, type PaneSize } from './viewport/pane-size.ts';
import { viewerMoves } from './viewport/viewer-moves.ts';
import {
  attachZoom,
  type PaneSelection,
  type PaneZoom,
} from './viewport/zoom-pane.ts';

/** How far from the pane's edge a box or wire the focus moves to comes into view */
const FOCUS_MARGIN = 16;
/** How long the view takes to bring the focused box or wire into view */
const FOCUS_PAN = 200;

interface GraphViewportOptions {
  /** The pane, which d3-zoom listens on, and whose background draws the lines */
  pane: RefObject<HTMLDivElement | null>;
  /** The layer of boxes and wires, which moves and scales */
  layer: RefObject<HTMLDivElement | null>;
  boxes: ViewBox[];
  /** Whether the boxes have their sizes, so that the view fits them as it opens */
  ready: boolean;
  /** Whether the view fits the graph again as the pane's size changes, while the viewer hasn't moved it */
  refitOnResize: boolean;
  onMoveStart?: () => void;
  onResize?: (size: PaneSize) => void;
  /** Whether a drag on a box moves the box, and not the view */
  dragsBoxes: boolean;
  /** Whether a drag on a handle draws a wire, and doesn't move the view */
  drawsWires: boolean;
  /** Whether a double click on the empty pane zooms in */
  zoomsOnDoubleClick: boolean;
}

/**
 * The view's viewport on its pane, and the moves that the view's controls make. It gives `ref`
 * the graph's handle on the view, and fits the graph as it opens, once it has its size and its
 * boxes, with their sizes.
 */
export function useGraphViewport(
  ref: ForwardedRef<GraphViewHandle>,
  options: GraphViewportOptions
) {
  const { pane, layer, boxes, ready } = options;
  const latest = useLatest(options);
  const behavior = useRef<PaneZoom>(undefined);
  const selection = useRef<PaneSelection>(undefined);
  const viewport = useRef<Viewport>({ x: 0, y: 0, zoom: 1 });
  const listeners = useRef(new Set<(viewport: Viewport) => void>());
  const animation = useRef<number>(undefined);
  const size = useRef<PaneSize>({ width: 0, height: 0 });
  const [paneSize, setPaneSize] = useState(size.current);
  // Whether the view shows the graph as fitView fits it, which a resize keeps, until it moves
  const fitted = useRef(false);
  const [opened, setOpened] = useState(false);

  const draw = useCallback(
    (next: Viewport) => {
      viewport.current = next;
      if (layer.current) {
        layer.current.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.zoom})`;
      }
      if (pane.current) {
        const gap = LINE_GAP * next.zoom;
        pane.current.style.backgroundSize = `${gap}px ${gap}px`;
        pane.current.style.backgroundPosition = `${next.x}px ${next.y}px`;
      }
      listeners.current.forEach((listener) => listener(next));
    },
    [pane, layer]
  );

  const getViewport = useCallback(() => viewport.current, []);
  /** Calls `listener` with each viewport, as the view moves, until the returned call */
  const subscribe = useCallback((listener: (next: Viewport) => void) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  // The point of the flow under a point on the screen
  const toFlow = useCallback(
    (point: Point) => {
      const rect = pane.current?.getBoundingClientRect();
      return screenToFlow(
        point,
        { x: rect?.left ?? 0, y: rect?.top ?? 0 },
        viewport.current
      );
    },
    [pane]
  );

  const stopAnimation = useCallback(() => {
    if (animation.current !== undefined) {
      cancelAnimationFrame(animation.current);
      animation.current = undefined;
    }
  }, []);
  // A move of the viewer's, not the view's own: it stops the view's own, and the view no longer
  // shows the graph fitted
  const viewerMove = useCallback(() => {
    stopAnimation();
    fitted.current = false;
    latest.current.onMoveStart?.();
  }, [stopAnimation, latest]);

  const setViewport = useCallback(
    (target: Viewport, { duration = 0 } = {}) => {
      stopAnimation();
      const zoomBehavior = behavior.current;
      const zoomSelection = selection.current;
      if (!zoomBehavior || !zoomSelection) {
        return;
      }
      const go = (to: Viewport) =>
        zoomBehavior.transform(
          zoomSelection,
          zoomIdentity.translate(to.x, to.y).scale(to.zoom)
        );
      const from = viewport.current;
      if (duration <= 0 || sameViewport(from, target)) {
        go(target);
        return;
      }
      animateViewport(animation, from, target, duration, go);
    },
    [stopAnimation]
  );

  const fitView = useCallback(() => {
    const { width, height } = size.current;
    const { boxes: shown } = latest.current;
    if (shown.length === 0 || width === 0 || height === 0) {
      return;
    }
    setViewport(
      viewportForBounds(
        boundsOf(shown.map((box) => box.rect)),
        width,
        height
      )
    );
    fitted.current = true;
  }, [setViewport, latest]);

  const fitBounds = useCallback(
    (rect: Rect, { width, padding = FIT_PADDING, duration }: FitOptions = {}) => {
      const { height } = size.current;
      if (height === 0) {
        return;
      }
      fitted.current = false;
      setViewport(
        viewportForBounds(
          rect,
          width ?? size.current.width,
          height,
          MIN_ZOOM,
          FIT_MAX_ZOOM,
          padding
        ),
        { duration }
      );
    },
    [setViewport]
  );

  /** Brings `rect`, of the flow, into view, as the focus reaches the box or wire there */
  const bringIntoView = useCallback(
    (rect: Rect) => {
      const { width, height } = size.current;
      const next = panToShow(rect, viewport.current, width, height, FOCUS_MARGIN);
      if (!sameViewport(next, viewport.current)) {
        fitted.current = false;
        setViewport(next, { duration: FOCUS_PAN });
      }
    },
    [setViewport]
  );

  useImperativeHandle(
    ref,
    () => ({
      getViewport: () => viewport.current,
      setViewport: (next, options) => {
        fitted.current = false;
        setViewport(next, options);
      },
      fitBounds,
      fitView,
      screenToFlow: toFlow,
    }),
    [setViewport, fitBounds, fitView, toFlow]
  );

  // d3-zoom on the pane, once: a drag pans, and a pinch, ctrl and the wheel, or a double click
  // zoom; the wheel alone pans, as the view's own listener does
  useLayoutEffect(() => {
    const attached = attachZoom(pane.current!, {
      latest,
      viewport,
      size,
      draw,
      viewerMove,
    });
    behavior.current = attached.behavior;
    selection.current = attached.selection;
    draw(viewport.current);
    return () => {
      stopAnimation();
      attached.detach();
    };
  }, [pane, latest, draw, viewerMove, stopAnimation]);

  // The pane's size, which the view fits the graph in as it opens, and again as it changes while
  // it shows the graph fitted
  useLayoutEffect(() => {
    const element = pane.current!;
    const resized = (width: number, height: number) => {
      if (width === size.current.width && height === size.current.height) {
        return;
      }
      size.current = { width, height };
      setPaneSize(size.current);
      latest.current.onResize?.(size.current);
      if (fitted.current && latest.current.refitOnResize) {
        fitView();
      }
    };
    return observePaneSize(element, resized);
  }, [pane, latest, fitView]);

  // Fitted as it opens, once it has its size and its boxes, with their sizes
  useLayoutEffect(() => {
    if (opened || !ready || boxes.length === 0 || paneSize.width === 0) {
      return;
    }
    fitView();
    setOpened(true);
  }, [opened, ready, boxes, paneSize, fitView]);

  // The viewer's moves, by the zoom bar, the keys and the minimap
  const { zoomIn, zoomOut, zoomTo, fit, panFlowBy, onPaneKeyDown } =
    viewerMoves({
      behavior,
      selection,
      viewport,
      size,
      viewerMove,
      fitView,
      setViewport,
    });

  return {
    /** The pane's size, as it last rendered */
    paneSize,
    /** Whether the view has fitted the graph as it opened, and shows it */
    opened,
    getViewport,
    subscribe,
    toFlow,
    bringIntoView,
    zoomIn,
    zoomOut,
    zoomTo,
    fit,
    panFlowBy,
    onPaneKeyDown,
  };
}
