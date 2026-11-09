import { t } from '@microquant/model/core/i18n/locale';
import {
  forwardRef,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
} from 'react';
import {
  ActionIcon,
  Button,
  Flex,
  Popover,
  type TextInputProps,
} from '@mantine/core';
import { DatePicker, DatesProvider } from '@mantine/dates';
import { useMergedRef } from '@mantine/hooks';
import {
  dateToLocalText,
  fromWallTime,
  getCommonDateRanges,
  localMoment,
  parseLocalText,
} from '@microquant/model/core/utils/date-utils';
import { debounce } from 'lodash-es';
import moment from 'moment';

import { completeRangeTyping, dayFormat, useDatesSettings } from '../i18n/dates.ts';
import { calendarLabels, useCalendarKeys } from './calendar-keys.ts';
import CustomButton from './CustomButton.tsx';
import CustomIcon from './CustomIcon.tsx';
import CustomTextInput from './CustomTextInput.tsx';

export interface DateRangeObj {
  toDate: Date | null;
  fromDate: Date | null;
}

interface CustomDateRangeProps {
  label?: React.ReactNode;
  placeholder?: string | undefined;
  value: DateRangeObj | null;
  onChange?(value: DateRangeObj): void;
  disabled?: boolean;
  required?: boolean;
  inputProps?: TextInputProps;
}

// A day of a range typed or pasted: ISO's YYYY-MM-DD, as the Date Picker reads too, or the chosen
// formats' order, as the day's start in the chosen time zone. Invalid for text that isn't a day.
function parseRangeDay(text: string, format: string): Date {
  const iso = moment.utc(text.trim(), 'YYYY-MM-DD', true);
  return iso.isValid() ? fromWallTime(iso.valueOf()) : parseLocalText(text.trim(), format);
}

/**
 * The range that typed or pasted text holds, in order, or undefined when it doesn't hold two days:
 * the days are split at " - ", as the field writes them, or at a tab, as two cells copied side by
 * side from a spreadsheet are pasted.
 */
export function parseRangeText(text: string, format = dayFormat()): DateRangeObj | undefined {
  const parts = text.trim().split(/\s+[-\u2013]\s+|\t+/);
  if (parts.length !== 2) return undefined;
  const [fromDate, toDate] = parts.map((part) => parseRangeDay(part, format)) as [Date, Date];
  if (isNaN(fromDate.getTime()) || isNaN(toDate.getTime())) return undefined;
  // Days typed with the later one first go in order, as the calendar puts them
  return fromDate > toDate ? { fromDate: toDate, toDate: fromDate } : { fromDate, toDate };
}

const CustomDateRange = forwardRef<HTMLInputElement, CustomDateRangeProps>(
  (
    {
      label,
      value: initValue,
      onChange: initOnChange,
      disabled,
      required,
      placeholder,
      inputProps,
    }: CustomDateRangeProps,
    ref
  ) => {
    // The days as the chosen formats write them, and the calendar in the chosen language
    const COMMON_DATE_FORMAT = dayFormat();
    const datesSettings = useDatesSettings();
    const [internalValue, setInternalValue] = useState(initValue);
    const value = initOnChange ? initValue : internalValue;
    const onChange = initOnChange ? initOnChange : setInternalValue;
    const [textValue, setTextValue] = useState(() => {
      const divider = initValue?.fromDate ? ' - ' : '';
      return (
        dateToLocalText(initValue?.fromDate, COMMON_DATE_FORMAT) +
        divider +
        dateToLocalText(initValue?.toDate, COMMON_DATE_FORMAT)
      );
    });
    const [opened, setOpened] = useState(false);
    const clickCounter = useRef(0);
    const incrementCounter = debounce(() => {
      clickCounter.current = 0;
    }, 250);
    // The field's range as the chosen formats write it
    const rangeText = (range: DateRangeObj | null) =>
      dateToLocalText(range?.fromDate, COMMON_DATE_FORMAT) +
      (range?.fromDate ? ' - ' : '') +
      dateToLocalText(range?.toDate, COMMON_DATE_FORMAT);
    // The text last sent, which Tab sends as it leaves the field, so its blur doesn't send it again
    const sent = useRef<string | null>(null);
    // The range typed or pasted, once the user is done with it: two days are sent, and other text
    // goes back to the field's range
    const commit = () => {
      if (textValue === sent.current) return;
      const typed = parseRangeText(textValue, COMMON_DATE_FORMAT);
      if (typed === undefined) {
        setTextValue(rangeText(value));
        return;
      }
      setTextValue(rangeText(typed));
      if (
        typed.fromDate?.getTime() !== value?.fromDate?.getTime() ||
        typed.toDate?.getTime() !== value?.toDate?.getTime()
      ) {
        sent.current = textValue;
        onChange(typed);
      }
    };
    // The calendar under the field, which the focus may move to without leaving the field's range
    const keys = useCalendarKeys({ opened, setOpened, beforeCalendar: commit });
    const { dropdown } = keys;
    const fieldRef = useMergedRef(ref, keys.field);
    // Weeks from the formats' first day, as the calendar's
    const commonDateRanges = getCommonDateRanges(datesSettings.firstDayOfWeek);

    const [date, setDate] = useState({
      fromDate: initValue?.fromDate || null,
      toDate: initValue?.toDate || null,
    });

    useEffect(() => {
      setDate({
        fromDate: initValue?.fromDate || null,
        toDate: initValue?.toDate || null,
      });
    }, [initValue]);

    useEffect(() => {
      const divider = initValue?.fromDate ? ' - ' : '';
      setTextValue(
        dateToLocalText(initValue?.fromDate, COMMON_DATE_FORMAT) +
          divider +
          dateToLocalText(initValue?.toDate, COMMON_DATE_FORMAT)
      );
    }, [initValue, COMMON_DATE_FORMAT]);

    return (
      <Popover
        opened={opened}
        onChange={setOpened}
        withinPortal
        position="bottom-start"
        // The calendar's own keys close it, back to the field
        closeOnEscape={false}
      >
        <Popover.Target>
          <CustomTextInput
            ref={fieldRef}
            {...keys.fieldProps}
            placeholder={placeholder || `${COMMON_DATE_FORMAT} - ${COMMON_DATE_FORMAT}`.replace(/\[|\]/g, '')}
            label={label}
            value={textValue}
            disabled={disabled}
            onClick={(e) => {
              incrementCounter();
              const cursorPosition = e.currentTarget.selectionStart;
              const value = e.currentTarget.value;
              const { start, end } = clickSelection(
                value,
                cursorPosition,
                clickCounter.current
              );

              e.currentTarget.setSelectionRange(start, end);
              clickCounter.current++;
            }}
            onFocus={() => {
              if (keys.showsOnFocus()) setOpened(true);
            }}
            onChange={(e) => {
              // The formats' separators and " - " go in as the days are typed
              sent.current = null;
              setTextValue(completeRangeTyping(e.currentTarget.value, COMMON_DATE_FORMAT));
            }}
            // Leaving the field takes what it holds, as Enter does, unless the focus goes to the
            // calendar
            onBlur={(e: FocusEvent<HTMLInputElement>) => {
              if (!dropdown.current?.contains(e.relatedTarget as Node | null)) {
                commit();
              }
            }}
            onKeyDown={(e) => {
              if (keys.onFieldKeyDown(e)) return;
              if (e.key == 'Tab' || e.key == 'Enter') {
                setOpened(false);
                commit();
              }
            }}
            rightSection={
              value?.fromDate &&
              value.toDate &&
              !disabled && (
                <ActionIcon
                  onClick={() => onChange({ fromDate: null, toDate: null })}
                  aria-label={t('Clear date')}
                >
                  <CustomIcon icon="tabler:x" size="sm" />
                </ActionIcon>
              )
            }
            required={required}
            {...inputProps}
          />
        </Popover.Target>
        <Popover.Dropdown
          ref={dropdown}
          onFocus={keys.onDropdownFocus}
          onKeyDown={keys.onDropdownKeyDown}
        >
          <Flex align="center" direction="column" gap="md">
            <DatesProvider settings={datesSettings}>
              <DatePicker
                type="range"
                // Each day as YYYY-MM-DD in the chosen time zone, not as a local Date, whose
                // midnight doesn't exist on a day the browser's clock skips it
                defaultDate={date.fromDate ? dateToLocalText(date.fromDate, 'YYYY-MM-DD') : undefined}
                allowSingleDateInRange={false}
                ariaLabels={calendarLabels()}
                value={[
                  date.fromDate && dateToLocalText(date.fromDate, 'YYYY-MM-DD'),
                  date.toDate && dateToLocalText(date.toDate, 'YYYY-MM-DD'),
                ]}
                onChange={(newDays) => {
                  // The picker gives each day as YYYY-MM-DD: the day's start in the chosen time zone
                  const [fromDate, toDate] = newDays.map((day) =>
                    day ? fromWallTime(moment.utc(day, 'YYYY-MM-DD').valueOf()) : null
                  );
                  if (fromDate && toDate) {
                    onChange({ fromDate, toDate });
                  } else {
                    setDate({ fromDate: fromDate ?? null, toDate: null });
                  }
                }}
              />
            </DatesProvider>

            <Button.Group>
              <CustomButton
                size="xs"
                variant={
                  value &&
                  value.fromDate &&
                    localMoment(value.fromDate).isSame(
                    commonDateRanges.lastWeek.fromDate,
                    'day'
                  )
                    ? 'filled'
                    : 'default'
                }
                onClick={() => onChange(commonDateRanges.lastWeek)}
              >
                {t('LW')}
              </CustomButton>
              <CustomButton
                size="xs"
                variant={
                  value &&
                  value.fromDate &&
                    localMoment(value.fromDate).isSame(
                    commonDateRanges.lastMonth.fromDate,
                    'day'
                  )
                    ? 'filled'
                    : 'default'
                }
                onClick={() => onChange(commonDateRanges.lastMonth)}
              >
                {t('LM')}
              </CustomButton>
              <CustomButton
                size="xs"
                variant={
                  value &&
                  value.fromDate &&
                    localMoment(value.fromDate).isSame(
                    commonDateRanges.WTD.fromDate,
                    'day'
                  )
                    ? 'filled'
                    : 'default'
                }
                onClick={() => onChange(commonDateRanges.WTD)}
              >
                {t('WTD')}
              </CustomButton>
              <CustomButton
                size="xs"
                variant={
                  value &&
                  value.fromDate &&
                    localMoment(value.fromDate).isSame(
                    commonDateRanges.MTD.fromDate,
                    'day'
                  )
                    ? 'filled'
                    : 'default'
                }
                onClick={() => onChange(commonDateRanges.MTD)}
              >
                {t('MTD')}
              </CustomButton>
              <CustomButton
                size="xs"
                variant={
                  value &&
                  value.fromDate &&
                    localMoment(value.fromDate).isSame(
                    commonDateRanges.YTD.fromDate,
                    'day'
                  )
                    ? 'filled'
                    : 'default'
                }
                onClick={() => onChange(commonDateRanges.YTD)}
              >
                {t('YTD')}
              </CustomButton>
            </Button.Group>
          </Flex>
        </Popover.Dropdown>
      </Popover>
    );
  }
);

CustomDateRange.displayName = 'CustomDateRange';

/** What separates a range's two days in its text. */
const RANGE_DIVIDER = ' - ';

/**
 * The part of a range's text that a click at `cursor` selects, by how many clicks came just before
 * it: first the run of digits at the cursor, a day, a month or a year in any format, or the next
 * one where the cursor is between them; then the whole day on that side of the divider; then the
 * whole text. Read from the text, so it fits every format the days are written in, such as
 * MM/DD/YYYY, YYYY-MM-DD or "YYYY. MM. DD.".
 */
export function clickSelection(
  text: string,
  cursor: number | null,
  clicks: number
): { start: number; end: number } {
  const whole = { start: 0, end: text.length };
  if (cursor === null || clicks >= 2) return whole;
  if (clicks === 1) {
    const divider = text.indexOf(RANGE_DIVIDER);
    if (divider === -1) return whole;
    return cursor <= divider
      ? { start: 0, end: divider }
      : { start: divider + RANGE_DIVIDER.length, end: text.length };
  }
  const runs = [...text.matchAll(/\d+/g)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
  return (
    runs.find(({ start, end }) => cursor >= start && cursor <= end) ??
    runs.find(({ start }) => start > cursor) ??
    runs[runs.length - 1] ??
    whole
  );
}

export default CustomDateRange;
