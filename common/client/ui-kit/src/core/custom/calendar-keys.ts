// The keys of a date field whose calendar opens under it as the field gets the focus, as the date
// picker dialog of the ARIA Authoring Practices has them. The calendar sits in a popover at the
// end of the page, so Tab from the field passes it by: Down arrow takes the focus into it instead,
// to its day in the tab order, where Mantine's own keys move between the days and Enter or Space
// picks one. Tab and Shift+Tab go round the calendar's controls, as in a dialog, and Escape closes
// it and gives the focus back to the field. Escape in the field closes the calendar too, so it
// doesn't stay over what's under it. A Mantine dialog around the field closes on Escape from a
// listener on the window, ahead of the field's own, unless the key's target carries
// data-mantine-stop-propagation: the field carries it while the calendar shows, and each control
// in the calendar as it takes the focus, so Escape closes the calendar only.
import { t } from '@microquant/model/core/i18n/locale';
import { useRef, type FocusEvent, type KeyboardEvent } from 'react';
import type { CalendarAriaLabels } from '@mantine/dates';

/** What may take the focus with Tab in the calendar, in the page's order. */
const CONTROLS = 'button:not([disabled]), input:not([disabled]), [tabindex]';

/** How long the focus waits for the calendar to show, in steps of about a frame. */
const SHOW_STEPS = 20;

/** The controls in `root` that Tab stops at. */
function tabStops(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(CONTROLS)].filter(
    (control) => control.tabIndex >= 0
  );
}

/** The names of the calendar's buttons, which are only icons or a month's or a year's name. */
export function calendarLabels(): CalendarAriaLabels {
  return {
    previousMonth: t('Previous month'),
    nextMonth: t('Next month'),
    previousYear: t('Previous year'),
    nextYear: t('Next year'),
    previousDecade: t('Previous decade'),
    nextDecade: t('Next decade'),
    monthLevelControl: t('Choose a month'),
    yearLevelControl: t('Choose a year'),
  };
}

/**
 * The calendar's keys, for a field whose popover `opened` and `setOpened` show or hide.
 * `beforeCalendar` takes what was typed in the field before the focus leaves it for the calendar.
 */
export function useCalendarKeys({
  opened,
  setOpened,
  beforeCalendar,
}: {
  opened: boolean;
  setOpened(opened: boolean): void;
  beforeCalendar?(): void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const dropdown = useRef<HTMLDivElement>(null);
  // Set while Escape gives the focus back to the field, whose focus would show the calendar again
  const returning = useRef(false);

  // The calendar's day in the tab order: the picked day, else today, else the month's first. A
  // calendar just asked for shows after a render, so the focus waits for it.
  const focusDay = (steps = SHOW_STEPS) => {
    const day = dropdown.current?.querySelector<HTMLElement>('table button[tabindex="0"]');
    if (day) day.focus();
    else if (steps > 0) setTimeout(() => focusDay(steps - 1), 16);
  };

  /** Whether the field's focus shows the calendar: not when Escape brought it back from it. */
  const showsOnFocus = () => {
    const back = returning.current;
    returning.current = false;
    return !back;
  };

  /** Handles Down arrow and Escape in the field, and says whether it did. */
  const onFieldKeyDown = (event: KeyboardEvent<HTMLInputElement>): boolean => {
    // Shift selects text and Ctrl or ⌘ move the caret: only Down and Alt+Down open the calendar
    if (
      event.key === 'ArrowDown' &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault();
      beforeCalendar?.();
      if (!opened) setOpened(true);
      focusDay();
      return true;
    }
    if (event.key === 'Escape' && opened) {
      event.preventDefault();
      event.stopPropagation();
      setOpened(false);
      return true;
    }
    return false;
  };

  /** The field's attribute that keeps its Escape from a dialog around it while the calendar shows. */
  const fieldProps = { 'data-mantine-stop-propagation': opened || undefined };

  /** Marks the calendar's control that takes the focus, so its Escape stays the calendar's. */
  const onDropdownFocus = (event: FocusEvent<HTMLDivElement>) => {
    event.target.setAttribute('data-mantine-stop-propagation', 'true');
  };

  /** Keeps Tab in the calendar and closes it on Escape, back to the field. */
  const onDropdownKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpened(false);
      returning.current = true;
      field.current?.focus();
      // A field that couldn't take the focus sent no focus event to clear it
      if (document.activeElement !== field.current) returning.current = false;
      return;
    }
    if (event.key !== 'Tab' || !dropdown.current) return;
    const stops = tabStops(dropdown.current);
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return {
    field,
    dropdown,
    fieldProps,
    showsOnFocus,
    onFieldKeyDown,
    onDropdownFocus,
    onDropdownKeyDown,
  };
}
