// The focus and the keys on our own graph view's boxes: one box is the tab stop, the last one
// focused, the arrow keys move the focus along the wires, Enter or Space click a box, and the box
// the focus reaches comes into view. Where boxes move, Shift and an arrow key move the focused box
// a line of the background's grid, as a drag does, for the keyboard.
import { t } from '@microquant/model/core/i18n/locale';
import {
  useMemo,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from 'react';
import { withBrowserModifier } from '@microquant/ui-kit/core/utils/browser-keys.ts';

import { LINE_GAP, snap, type Point, type Rect } from './geometry.ts';
import { isArrowKey, nextBox } from './navigation.ts';
import { useLatest } from './useLatest.ts';
import type { BoxProps, ViewBox, ViewWire } from './view-types.ts';

interface BoxFocusOptions {
  /** The pane, which holds the boxes' elements */
  pane: RefObject<HTMLDivElement | null>;
  boxes: ViewBox[];
  wires: ViewWire[];
  byId: ReadonlyMap<string, ViewBox>;
  /** The boxes' role: a button each, or a group of controls, as the editor's are */
  role: BoxProps['role'];
  /** A box clicked, or Enter or Space on it */
  onClick: (id: string) => void;
  /**
   * Moves a box to `position`, its top left on the background's lines: Shift and the arrow keys
   * move boxes where it's given
   */
  onMove?: (id: string, position: Point) => void;
  bringIntoView: (rect: Rect) => void;
}

/** Where each arrow key moves a box, in lines of the background's grid */
const STEPS = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
} as const;

/**
 * A box's own controls, such as the editor's ⋮, whose click is theirs: it doesn't click the box
 * too, which would open its run details beside what the control opens
 */
const BOX_CONTROLS = 'button, a, input, select, textarea, [role="menuitem"]';

/** The keys that move a box, Shift and each arrow, as `aria-keyshortcuts` lists them */
const MOVE_SHORTCUTS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
  .map((arrow) => `Shift+${arrow}`)
  .join(' ');

/**
 * The boxes' tab stop, and the props of each box's element. One set of handlers serves every box,
 * which reads its id from its element.
 */
export function useBoxFocus(options: BoxFocusOptions) {
  const { boxes, byId, role, bringIntoView } = options;
  const latest = useLatest(options);
  // The box that Tab reaches, the last one focused
  const [current, setCurrent] = useState<string>();
  const tabStop = current !== undefined && byId.has(current) ? current : boxes[0]?.id;

  const handlers = useMemo(() => {
    const idOf = (event: { currentTarget: Element }) =>
      event.currentTarget.getAttribute('data-box-id')!;
    return {
      onClick: (event: ReactMouseEvent<HTMLElement>) => {
        const control = (event.target as Element).closest?.(BOX_CONTROLS);
        if (control && control !== event.currentTarget && event.currentTarget.contains(control)) {
          return;
        }
        latest.current.onClick(idOf(event));
      },
      onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => {
        // A key of a control in the box is the control's
        if (event.target !== event.currentTarget) {
          return;
        }
        const id = idOf(event);
        const { boxes: all, wires, pane } = latest.current;
        if (isArrowKey(event.key)) {
          // With Ctrl, ⌘ or Alt, an arrow is the browser's Back or Forward
          if (withBrowserModifier(event)) {
            return;
          }
          const { onMove, byId: placed } = latest.current;
          const box = placed.get(id);
          // Shift moves the box a line, as a drag does, where boxes move
          if (event.shiftKey && onMove && box) {
            const [dx, dy] = STEPS[event.key];
            const rect = {
              ...box.rect,
              x: snap(box.rect.x) + dx * LINE_GAP,
              y: snap(box.rect.y) + dy * LINE_GAP,
            };
            onMove(id, { x: rect.x, y: rect.y });
            bringIntoView(rect);
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          const next = nextBox(id, event.key, all, wires);
          if (next !== undefined) {
            pane.current
              ?.querySelector<HTMLElement>(`[data-box-id="${next}"]`)
              ?.focus({ preventScroll: true });
          }
        } else if (event.key === 'Enter' || event.key === ' ') {
          latest.current.onClick(id);
        } else {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
      },
      // The box the focus reaches comes into view
      onFocus: (event: ReactFocusEvent<HTMLElement>) => {
        const id = idOf(event);
        setCurrent(id);
        const box = latest.current.byId.get(id);
        if (box) {
          bringIntoView(box.rect);
        }
      },
    };
  }, [latest, bringIntoView]);

  const movable = options.onMove !== undefined;
  const boxProps = (id: string): BoxProps => ({
    role,
    tabIndex: id === tabStop ? 0 : -1,
    'data-box-id': id,
    ...(movable && {
      'aria-keyshortcuts': MOVE_SHORTCUTS,
      'aria-description': t('Shift and the arrow keys move it.'),
    }),
    ...handlers,
  });

  return { tabStop, boxProps };
}
