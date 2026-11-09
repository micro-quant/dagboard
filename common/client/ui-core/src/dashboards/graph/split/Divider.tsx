import { t } from '@microquant/model/core/i18n/locale';
import {
  useRef,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Box } from '@mantine/core';
import { withBrowserModifier } from '@microquant/ui-kit/core/utils/browser-keys.ts';

import useLayoutStore, {
  MAX_SPLIT_SIZE,
  MIN_SPLIT_SIZE,
  SPLIT_SIZE,
} from '../../../core/hooks/useLayoutStore.ts';
import { DashboardResizeHandle } from '../../components/layouts/DashboardResizeHandle.tsx';
import { dragSnap, keyEnd, keySize, type Snap } from './divider-moves.ts';
import { SNAP_HINTS, snapGraph } from './snap.ts';

/**
 * The split's divider, whose value is the graph's share of the split's height, in percent. Dragged
 * past the top it closes the graph, and past the bottom it expands it, as Home and End do pressed
 * again at their end, and the size stays as it was before.
 */
export function Divider({
  size,
  snap,
  onSnap,
}: {
  size: number;
  /** Where the drag would take the graph, were it released now */
  snap?: Snap;
  onSnap: (snap?: Snap) => void;
}) {
  // ** global state ** //
  const setSize = useLayoutStore((state) => state.setDashboardSplitSize);
  const editing = useLayoutStore(
    (state) => state.dashboardEditMode !== undefined
  );

  // ** refs ** //
  // The size before Home or End moved it to their end, which their second press keeps
  const beforeKey = useRef<number | undefined>(undefined);

  // ** local vars ** //
  const shown = Math.round(size);
  const valueText = snap
    ? SNAP_HINTS[snap]()
    : size <= MIN_SPLIT_SIZE
      ? t('{shown} %, Home again closes the graph', { shown })
      : size >= MAX_SPLIT_SIZE
        ? t('{shown} %, End again expands the graph', { shown })
        : `${shown} %`;

  // ** handlers ** //
  // From where the graph's pane was as the drag started, so the divider doesn't jump to the pointer
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const graph = handle.previousElementSibling?.getBoundingClientRect();
    const dagboard = handle.nextElementSibling?.getBoundingClientRect();
    if (!graph || !dagboard) return;
    const from = event.clientY;
    const room = graph.height + dagboard.height;
    if (room <= 0) return;
    handle.setPointerCapture?.(event.pointerId);
    beforeKey.current = undefined;
    const before = size;
    let to: Snap | undefined;
    const onMove = (move: PointerEvent) => {
      const height = graph.height + move.clientY - from;
      const share = (height / room) * 100;
      to = dragSnap(height, room);
      onSnap(to);
      setSize(share);
    };
    const onEnd = (end: PointerEvent) => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onEnd);
      handle.removeEventListener('pointercancel', onEnd);
      if (to === undefined) {
        return;
      }
      setSize(before);
      if (end.type === 'pointerup') {
        snapGraph(to, editing, () => onSnap(undefined));
      } else {
        onSnap(undefined);
      }
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onEnd);
    handle.addEventListener('pointercancel', onEnd);
  };
  // With Ctrl, ⌘ or Alt, an arrow is the browser's Back or Forward
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (withBrowserModifier(event)) return;
    const end = keyEnd(event.key, size);
    if (end) {
      event.preventDefault();
      if (beforeKey.current !== undefined) {
        setSize(beforeKey.current);
      }
      snapGraph(end, editing, () => undefined);
      return;
    }
    const to = keySize(event.key, size, event.shiftKey);
    if (to === undefined) return;
    event.preventDefault();
    beforeKey.current =
      event.key === 'Home' || event.key === 'End' ? size : undefined;
    setSize(to);
  };

  return (
    <Box
      role="separator"
      aria-orientation="horizontal"
      aria-label={t('Resize the graph')}
      aria-valuenow={shown}
      aria-valuemin={MIN_SPLIT_SIZE}
      aria-valuemax={MAX_SPLIT_SIZE}
      aria-valuetext={valueText}
      title={t('Drag to resize, to the top to close the graph or to the bottom to expand it, and double-click to reset')}
      tabIndex={0}
      flex="0 0 auto"
      className="display-none-during-browser-print"
      data-tour="dagboard-split-handle"
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={() => {
        beforeKey.current = undefined;
        setSize(SPLIT_SIZE);
      }}
      style={{ cursor: 'row-resize', touchAction: 'none' }}
    >
      <DashboardResizeHandle orientation="horizontal" />
    </Box>
  );
}
