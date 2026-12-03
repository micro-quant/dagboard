// The first-app tutorial's popover, which its offer, its steps and its end each show in.
// A tooltip whose control is in a dialog, such as the brick picker, shows beside the dialog where
// there's room, and else over it, covering as little of its fields as it can, and while a dialog is
// open, a control outside it doesn't count as on screen. A tooltip is a dialog that doesn't take
// the focus, whose buttons Tab goes round once it has it, and one that can come in from its
// control, as the offer beside the +, is next after that control in the Tab order. It stays where
// it is while a press on it lasts, so that a click lands on the button it began on.
import { Group, Paper, Portal, Stack, Text } from '@mantine/core';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';

import { BESIDE_THE_PAGE } from '../../../core/tips/anchors.ts';
import {
  EDGE,
  TIP_WIDTH,
  type Box as Area,
} from '../../../core/tips/placement.ts';
import {
  DIALOG_CONTROLS,
  OVER_DIALOG_Z_INDEX,
  TIP_Z_INDEX,
  useAnchorRect,
  useBesideDialog,
  usePlacement,
} from '../../../core/tips/useTipPlacement.ts';
import { Ring } from './Ring.tsx';
import { SaidOnce } from './SaidOnce.tsx';
import { useOptionRect } from './useOptionRect.ts';
import { usePopoverFocus } from './usePopoverFocus.ts';

// What a tooltip covers as little of as it can, besides the results and the drawers: a menu that's
// open, such as the +'s, and the fields and buttons of a dialog that's open
const AVOIDED = ['[role="menu"]', DIALOG_CONTROLS].join(', ');
const avoided = (): Area[] =>
  [...document.querySelectorAll<HTMLElement>(AVOIDED)].map((element) =>
    element.getBoundingClientRect()
  );

// Without an anchor: at the middle of the page's foot
const FOOT = 24;
const AT_THE_FOOT: CSSProperties = {
  left: '50%',
  bottom: FOOT,
  width: TIP_WIDTH,
  transform: 'translateX(-50%)',
  maxHeight: `calc(100dvh - ${FOOT + EDGE}px)`,
};

interface GuidePopoverProps {
  kind: 'offer' | 'step' | 'end';
  step?: string;
  /**
   * The `data-tour` of the control it's beside: without it, at the middle of the page's foot, clear
   * of the notifications at its right, such as the first save's
   */
  anchor?: string;
  /** What the option to pick in an open list has in its name, which a ring shows too */
  option?: string;
  heading?: string;
  title: string;
  text: string;
  extra?: ReactNode;
  actions: ReactNode;
  /** What Escape does in a popover with no anchor, such as closing it */
  onEscape?: () => void;
  /**
   * What a live region says once as it shows, for a popover that shows unasked and doesn't take
   * the focus, as the offer
   */
  said?: string;
  /**
   * Whether Tab from its anchor goes into it, as if it came next after the anchor in the page, so
   * the keyboard reaches a popover that shows unasked without the focus being moved for the user
   */
  fromAnchor?: boolean;
}

/**
 * The tutorial's popover, as a first-use tip's: beside its anchor, which a ring shows, where
 * it covers the least of the page, and over a dialog that its anchor is in, beside the dialog where
 * there's room.
 */
export function GuidePopover({
  kind,
  step,
  anchor,
  option,
  heading,
  title,
  text,
  extra,
  actions,
  onEscape,
  said,
  fromAnchor = false,
}: GuidePopoverProps) {
  // ** global state ** //
  const rect = useAnchorRect(anchor ?? '');
  const optionRect = useOptionRect(option);

  // ** local state ** //
  const popover = useRef<HTMLDivElement>(null);
  const placement = usePlacement(
    anchor === undefined ? undefined : rect,
    popover,
    avoided
  );
  const { inDialog, beside } = useBesideDialog(anchor, rect, popover);
  const titleId = useId();
  const textId = useId();
  const { onClickCapture, onFocusCapture, onKeyDown } = usePopoverFocus(
    popover,
    anchor,
    onEscape,
    fromAnchor
  );

  // ** local vars ** //
  const zIndex = inDialog ? OVER_DIALOG_Z_INDEX : TIP_Z_INDEX;
  const position: CSSProperties =
    anchor === undefined
      ? AT_THE_FOOT
      : (beside ?? placement ?? { visibility: 'hidden' });
  const { held, onPointerDown } = useHeldWhilePressed(position);

  if (anchor !== undefined && !rect) {
    return null;
  }
  return (
    <Portal>
      {said && <SaidOnce text={said} />}
      {anchor !== undefined && rect && (
        <Ring of="anchor" rect={rect} gap={4} zIndex={zIndex} />
      )}
      {/* Inside the option, over the list, which is above the dialog */}
      {optionRect && (
        <Ring
          of="option"
          rect={optionRect}
          gap={0}
          zIndex="var(--mantine-z-index-max)"
        />
      )}
      <Paper
        ref={popover}
        role="dialog"
        {...{ [BESIDE_THE_PAGE]: true }}
        aria-labelledby={titleId}
        aria-describedby={textId}
        tabIndex={-1}
        onClickCapture={onClickCapture}
        onFocusCapture={onFocusCapture}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        data-first-app={kind}
        data-first-app-step={step}
        withBorder
        shadow="md"
        p="md"
        style={{
          position: 'fixed',
          zIndex,
          maxWidth: 'calc(100vw - 32px)',
          // Larger text, or wider spacing, can make it taller than the window: it then scrolls,
          // inside the window, rather than run past its edge with its title or buttons
          maxHeight: `calc(100dvh - ${2 * EDGE}px)`,
          overflowY: 'auto',
          ...(held ?? position),
        }}
      >
        <Stack gap={4}>
          {heading && (
            <Text size="xs" c="dimmed">
              {heading}
            </Text>
          )}
          <Text fw={500} id={titleId}>
            {title}
          </Text>
          <Text size="sm" c="dimmed" id={textId}>
            {text}
          </Text>
        </Stack>
        {extra}
        {/* Its buttons wrap where it's narrow, as beside the brick editor */}
        <Group justify="space-between" gap="xs" mt="md">
          {actions}
        </Group>
      </Paper>
    </Portal>
  );
}

/**
 * The popover's `position` as a press on it began, while the press lasts, else undefined, and the
 * handler that starts the hold. The popover follows its anchor on a timer, so it moves a moment
 * after the anchor does, as when the dialog the anchor is in slides into place as it opens: a
 * press that began on one of its buttons, such as Fill in, would end elsewhere, and its click
 * would go to neither, with the focus left on the button. The hold ends after the release's click.
 */
function useHeldWhilePressed(position: CSSProperties): {
  held: CSSProperties | undefined;
  onPointerDown: () => void;
} {
  const [held, setHeld] = useState<CSSProperties>();
  // Stops the hold's listening for the release, and its wait to let go after it
  const stop = useRef<(() => void) | null>(null);

  useEffect(() => () => stop.current?.(), []);

  const onPointerDown = () => {
    stop.current?.();
    setHeld(position);
    let timer: number | undefined;
    const release = () => {
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      // The click comes after the release, in the same task
      timer = window.setTimeout(() => {
        stop.current = null;
        setHeld(undefined);
      });
    };
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    stop.current = () => {
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.clearTimeout(timer);
    };
  };

  return { held, onPointerDown };
}
