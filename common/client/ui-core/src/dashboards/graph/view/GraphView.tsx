import { t } from '@microquant/model/core/i18n/locale';
import {
  forwardRef,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';

import { boundsOf, type Point } from './geometry.ts';
import classes from './graph-view.module.css';
import GraphWires from './GraphWires.tsx';
import Minimap, { useMinimapShown } from './Minimap.tsx';
import { useBoxFocus } from './useBoxFocus.ts';
import { useBoxGestures } from './useBoxGestures.ts';
import { useBoxMeasures } from './useBoxMeasures.ts';
import { useGraphViewport } from './useGraphViewport.ts';
import { useWireFocus } from './useWireFocus.ts';
import type {
  BoxMeasure,
  BoxProps,
  ConnectionStart,
  GraphControl,
  GraphViewHandle,
  ViewBox,
  ViewConnection,
  ViewWire,
} from './view-types.ts';
import ZoomBar from './ZoomBar.tsx';

export type {
  BoxProps,
  GraphViewHandle,
  ViewBox,
  ViewWire,
} from './view-types.ts';

interface GraphViewProps {
  boxes: ViewBox[];
  wires: ViewWire[];
  /** Draws a box, its element with `props` */
  renderBox: (id: string, props: BoxProps) => ReactNode;
  onBoxClick?: (id: string) => void;
  onWireClick?: (wire: ViewWire) => void;
  onPaneClick?: () => void;
  /** As the viewer moves the view: by a drag, the wheel, a pinch, the keys or the controls */
  onMoveStart?: () => void;
  /** As the pane's size changes */
  onResize?: (size: { width: number; height: number }) => void;
  /** Whether the view fits the graph again as the pane's size changes, while the viewer hasn't moved it */
  refitOnResize?: boolean;
  /** The colour of the background's lines */
  lineColor: string;
  /** Whether the view offers its minimap, which shows once the viewer turns it on in the zoom bar */
  minimap?: boolean;
  /** More controls, after zoom and fit: one shows in the zoom bar, and more in its ⋯ menu */
  controls?: GraphControl[];
  /** What sits over the view, in its panels */
  children?: ReactNode;
  /** The boxes' role: a button each, or a group of controls, as the editor's are */
  boxRole?: BoxProps['role'];
  /**
   * Measures the boxes, where they draw at their own sizes, as the editor's do: their sizes, and
   * where their handles are, which they mark with `data-handle-type` and `data-handle-slot`
   */
  onMeasure?: (measured: ReadonlyMap<string, BoxMeasure>) => void;
  /** Whether the boxes have their sizes, so that the view fits them as it opens */
  ready?: boolean;
  /**
   * Moves a box where a drag drops it, or Shift and an arrow key move it, its top left on the
   * background's lines: boxes move where it's given
   */
  onBoxMove?: (id: string, position: Point) => void;
  /** A drag from a handle draws a wire, which ends at a handle of the other kind, where it's given */
  onConnect?: (connection: ViewConnection) => void;
  onConnectStart?: (start: ConnectionStart) => void;
  onConnectEnd?: () => void;
  /**
   * A click selects a wire, which Delete or Backspace then deletes, as they do the wire the focus
   * is on, where it's given
   */
  onWireDelete?: (wire: ViewWire) => void;
  /** A double click on the empty pane, where it does this rather than zoom */
  onPaneDoubleClick?: (at: { client: Point; flow: Point }) => void;
}

/**
 * Our own graph view, with only what the graph needs: boxes in one layer that moves and scales,
 * wires drawn in SVG under them, with their run states and arrowheads, and a background of lines.
 * It pans by a drag, the wheel or the arrow keys, and zooms by a pinch, ctrl and the wheel, a
 * double click, + and -, or its zoom bar, with d3-zoom. It fits the graph as it opens. The focus
 * moves along the wires with the arrow keys, and Enter clicks a box. Each move draws without
 * React: the layer's transform, the lines, the minimap and the bar's zoom. The bar shows the zoom,
 * which its menu sets, the view's own controls, and the minimap's toggle, where the view offers
 * it, which each viewer's browser keeps. For the editor, it measures boxes that draw at their own
 * sizes, drags them, or moves them with Shift and the arrow keys, draws wires from handle to
 * handle, and selects and deletes wires. Where a click on a wire does something, the wires take
 * the focus too: Tab reaches the focused box's first wire after the box, the up and down keys move
 * along the wires, left and right go to a wire's ends, Enter clicks it, and Delete or Backspace
 * delete it, and the focus goes on to the next wire.
 *
 * Each part is a hook beside it: the viewport (`useGraphViewport`), the boxes' measures
 * (`useBoxMeasures`), their drags and the wires drawn from their handles (`useBoxGestures`), and
 * the focus and keys on the boxes (`useBoxFocus`) and on the wires (`useWireFocus`). The wires
 * draw in `GraphWires`, and the zoom bar in `ZoomBar`.
 */
const GraphView = forwardRef<GraphViewHandle, GraphViewProps>(
  function GraphView(
    {
      boxes,
      wires,
      renderBox,
      onBoxClick,
      onWireClick,
      onPaneClick,
      onMoveStart,
      onResize,
      refitOnResize = true,
      lineColor,
      minimap = false,
      controls = [],
      children,
      boxRole = 'button',
      onMeasure,
      ready = true,
      onBoxMove,
      onConnect,
      onConnectStart,
      onConnectEnd,
      onWireDelete,
      onPaneDoubleClick,
    },
    ref
  ) {
    const root = useRef<HTMLDivElement>(null);
    const pane = useRef<HTMLDivElement>(null);
    const layer = useRef<HTMLDivElement>(null);
    const [minimapShown, setMinimapShown] = useMinimapShown();
    // The wire a click selected, which a click on a box or on the pane clears
    const [selectedWire, selectWire] = useState<string>();
    const byId = useMemo(
      () => new Map(boxes.map((box) => [box.id, box])),
      [boxes]
    );
    const editable = onBoxMove !== undefined || onConnect !== undefined;

    const view = useGraphViewport(ref, {
      pane,
      layer,
      boxes,
      ready,
      refitOnResize,
      onMoveStart,
      onResize,
      dragsBoxes: onBoxMove !== undefined,
      drawsWires: onConnect !== undefined,
      zoomsOnDoubleClick: onPaneDoubleClick === undefined,
    });
    const measured = useBoxMeasures({
      layer,
      boxes,
      byId,
      getViewport: view.getViewport,
      onMeasure,
    });
    const gestures = useBoxGestures({
      pane,
      boxes,
      wires,
      byId,
      measured,
      getViewport: view.getViewport,
      subscribe: view.subscribe,
      toFlow: view.toFlow,
      onBoxMove,
      onConnect,
      onConnectStart,
      onConnectEnd,
    });
    const boxFocus = useBoxFocus({
      pane,
      boxes,
      wires,
      byId,
      role: boxRole,
      bringIntoView: view.bringIntoView,
      onMove: onBoxMove,
      // A box clicked, which shows its details, leaves no wire selected, so Delete can't delete a
      // wire the user has moved on from
      onClick: (id) => {
        selectWire(undefined);
        onBoxClick?.(id);
      },
    });
    const wireFocus = useWireFocus({
      root,
      pane,
      wires,
      boxTabStop: boxFocus.tabStop,
      selectedWire,
      selectWire,
      onWireClick,
      onWireDelete,
      bringIntoView: view.bringIntoView,
    });
    const { shownBoxes, shownWires } = gestures;
    const bounds = useMemo(
      () => boundsOf(shownBoxes.map((box) => box.rect)),
      [shownBoxes]
    );

    const onPaneClicked = (event: ReactMouseEvent<HTMLDivElement>) => {
      const target = event.target as Element;
      if (!target.closest('[data-box-id], [data-wire-id]')) {
        selectWire(undefined);
        onPaneClick?.();
      }
    };

    const onPaneDoubleClicked = (event: ReactMouseEvent<HTMLDivElement>) => {
      if (onPaneDoubleClick && event.target === event.currentTarget) {
        const client = { x: event.clientX, y: event.clientY };
        onPaneDoubleClick({ client, flow: view.toFlow(client) });
      }
    };

    return (
      <div
        ref={root}
        className={classes.view}
        style={{ ['--graph-line' as string]: lineColor }}
        data-editable={editable || undefined}
        onClickCapture={gestures.onClickCapture}
      >
        <div
          ref={pane}
          className={classes.pane}
          tabIndex={0}
          aria-label={t('Graph. Drag, or use the arrow keys, to move it, and + and - to zoom.')}
          aria-roledescription="graph"
          data-tour="graph-view-pane"
          onKeyDown={view.onPaneKeyDown}
          onClick={onPaneClicked}
          onDoubleClick={onPaneDoubleClicked}
        >
          <div
            ref={layer}
            className={classes.layer}
            style={{ visibility: view.opened ? undefined : 'hidden' }}
          >
            {shownBoxes.map((box) => (
              <div
                key={box.id}
                className={classes.box}
                style={{ left: box.rect.x, top: box.rect.y }}
                data-box-place={box.id}
                data-dragging={gestures.dragging === box.id || undefined}
                onPointerDown={editable ? gestures.onBoxPointerDown : undefined}
              >
                {renderBox(box.id, boxFocus.boxProps(box.id))}
              </div>
            ))}
            {/* After the boxes, so that Tab reaches a box before its wires, and under them */}
            <GraphWires
              wires={shownWires}
              bounds={bounds}
              selected={wireFocus.selected}
              focusable={wireFocus.focusable}
              tabStop={wireFocus.tabStop}
              connection={gestures.connection}
              onClick={wireFocus.onClick}
              onKeyDown={wireFocus.onKeyDown}
              onFocus={wireFocus.onFocus}
            />
          </div>
        </div>
        <div className={classes.panel} data-position="bottom-left">
          <ZoomBar
            getViewport={view.getViewport}
            subscribe={view.subscribe}
            onZoomIn={view.zoomIn}
            onZoomOut={view.zoomOut}
            onZoomTo={view.zoomTo}
            onFit={view.fit}
            controls={controls}
            minimap={
              minimap
                ? { shown: minimapShown, onToggle: () => setMinimapShown(!minimapShown) }
                : undefined
            }
          />
        </div>
        {minimap && minimapShown && (
          <div className={classes.panel} data-position="bottom-right">
            <Minimap
              boxes={shownBoxes}
              width={view.paneSize.width}
              height={view.paneSize.height}
              getViewport={view.getViewport}
              subscribe={view.subscribe}
              onPan={view.panFlowBy}
            />
          </div>
        )}
        {children}
      </div>
    );
  }
);

export default GraphView;

/** A panel over the view, at a corner, as React Flow's */
export function Panel({
  position,
  children,
}: {
  position: 'top-left' | 'top-right';
  children: ReactNode;
}) {
  return (
    <div className={classes.panel} data-position={position}>
      {children}
    </div>
  );
}
