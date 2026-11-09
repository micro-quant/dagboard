// The tip's popover: its title, text and buttons beside the anchor it points at, which it
// outlines, or a sheet at the bottom on a narrow screen. It keeps the focus where it was, closes on
// Esc, and Tab moves between its buttons.
import { t } from '@microquant/model/core/i18n/locale';
import {
  useEffect,
  useId,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { Box, Button, Group, Paper, Portal, Text } from '@mantine/core';
import { useMediaQuery, useMergedRef } from '@mantine/hooks';

import { BESIDE_THE_PAGE, findAnchor } from '../anchors.ts';
import { EDGE } from '../placement.ts';
import { DIALOG_TIP_SETS } from '../tip-set-ids.ts';
import type { Tip, TipSetId } from '../tip-sets.ts';
import {
  DIALOG_CONTROLS,
  OVER_DIALOG_Z_INDEX,
  SHEET_Z_INDEX,
  TIP_Z_INDEX,
  useAnchorRect,
  useBesideDialog,
  usePlacement,
} from '../useTipPlacement.ts';
import { useCloseOnEscape, useSheetHeight } from './popover-hooks.ts';

// Mantine's sm breakpoint
const NARROW = '(max-width: 48em)';

// What a tip over a dialog covers as little of as it can, besides the results and the drawers
const dialogControls = () =>
  [...document.querySelectorAll<HTMLElement>(DIALOG_CONTROLS)].map((element) =>
    element.getBoundingClientRect()
  );

interface TipPopoverProps {
  set: TipSetId;
  tip: Tip;
  hasNext: boolean;
  onNext: () => void;
  onClose: () => void;
  onAnchorGone: () => void;
  onOff: () => void;
  onExplain: () => void;
}

export default function TipPopover({
  set,
  tip,
  hasNext,
  onNext,
  onClose,
  onAnchorGone,
  onOff,
  onExplain,
}: TipPopoverProps) {
  // ** global state ** //
  const narrow = useMediaQuery(NARROW, false, {
    getInitialValueInEffect: false,
  });
  const onTop = DIALOG_TIP_SETS.includes(set);
  const rect = useAnchorRect(tip.anchor, onTop);

  // ** local state ** //
  const popover = useRef<HTMLDivElement>(null);
  const placement = usePlacement(narrow ? null : rect, popover, dialogControls);
  const { inDialog, beside } = useBesideDialog(tip.anchor, rect, popover);
  // Next was picked from inside the popover, whose focus the next tip keeps
  const keepsFocus = useRef(false);
  const titleId = useId();
  const textId = useId();

  // ** effects ** //
  useEffect(() => {
    findAnchor(tip.anchor, onTop)?.scrollIntoView?.({
      block: 'nearest',
      inline: 'nearest',
    });
  }, [tip.anchor, onTop]);

  useEffect(() => {
    if (rect === null) onAnchorGone();
  }, [rect, onAnchorGone]);

  const setSheet = useSheetHeight(narrow);
  const popoverRef = useMergedRef(popover, setSheet);

  useCloseOnEscape(onClose);

  // The next tip keeps the focus that was in the popover: on its last button, once Next is gone
  useEffect(() => {
    if (!keepsFocus.current) return;
    keepsFocus.current = false;
    if (popover.current?.contains(document.activeElement)) return;
    const buttons = buttonsOf(popover.current);
    buttons[buttons.length - 1]?.focus();
  }, [tip]);

  if (!rect) return null;

  // ** local vars ** //
  // A phone's sheet is over the page's floating controls, such as a widget's number in edit
  // mode, which would cover its buttons, and under the drawers' sheets and the dialogs opened after it
  const zIndex = inDialog ? OVER_DIALOG_Z_INDEX : narrow ? SHEET_Z_INDEX : TIP_Z_INDEX;

  // ** handlers ** //
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const buttons = buttonsOf(popover.current);
    if (buttons.length === 0) return;
    event.preventDefault();
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    const to = event.shiftKey
      ? at <= 0
        ? buttons.length - 1
        : at - 1
      : (at + 1) % buttons.length;
    buttons[to]!.focus();
  };

  const next = () => {
    keepsFocus.current = !!popover.current?.contains(document.activeElement);
    onNext();
  };

  return (
    <Portal>
      {!narrow && (
        <Box
          aria-hidden
          style={{
            position: 'fixed',
            top: rect.top - 4,
            left: rect.left - 4,
            width: rect.width + 8,
            height: rect.height + 8,
            border: '2px solid var(--mantine-primary-color-filled)',
            borderRadius: 'var(--mantine-radius-md)',
            pointerEvents: 'none',
            zIndex,
          }}
        />
      )}
      <Paper
        ref={popoverRef}
        role="dialog"
        {...{ [BESIDE_THE_PAGE]: true }}
        aria-labelledby={titleId}
        aria-describedby={textId}
        data-tip-set={set}
        withBorder
        shadow="md"
        p="md"
        onKeyDown={onKeyDown}
        style={{
          position: 'fixed',
          zIndex,
          // Larger text, or wider spacing, can make it taller than the window: it then scrolls,
          // inside the window, rather than run past its edge with its title or buttons
          maxHeight: narrow ? '100dvh' : `calc(100dvh - ${2 * EDGE}px)`,
          overflowY: 'auto',
          ...(narrow
            ? SHEET
            : (beside ?? placement ?? { visibility: 'hidden' })),
        }}
      >
        <Text fw={500} id={titleId}>
          {tip.title}
        </Text>
        <Text size="sm" c="dimmed" mt={4} id={textId}>
          {tip.text}
        </Text>
        {tip.action === 'explain-dagboard' && (
          <Button size="xs" mt="sm" onClick={onExplain}>
            {t('Explain this dagboard')}
          </Button>
        )}
        {/* The row wraps where a language's labels don't fit beside each other, as German's don't,
            rather than cut "Don't show tips" short; Got it and Next stay on the right */}
        <Group justify="space-between" gap="xs" mt="md">
          <Button size="xs" variant="subtle" onClick={onOff}>
            {t("Don't show tips")}
          </Button>
          <Group gap="xs" wrap="nowrap" ml="auto">
            <Button size="xs" variant="default" onClick={onClose}>
              {t('Got it')}
            </Button>
            {hasNext && (
              <Button size="xs" onClick={next}>
                {t('Next')}
              </Button>
            )}
          </Group>
        </Group>
      </Paper>
    </Portal>
  );
}

const buttonsOf = (popover: HTMLElement | null): HTMLElement[] => [
  ...(popover?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? []),
];

const SHEET: CSSProperties = {
  left: 0,
  right: 0,
  bottom: 0,
  borderBottomLeftRadius: 0,
  borderBottomRightRadius: 0,
};
