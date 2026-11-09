import { localeTimeZone, t } from '@microquant/model/core/i18n/locale';
import React, { forwardRef, useEffect, useRef, useState, type FocusEvent } from 'react';
import {
  ActionIcon,
  Button,
  Flex,
  Popover,
  type MantineSize,
  type MantineStyleProps,
  type TextInputProps,
} from '@mantine/core';
import { DatePicker, DatesProvider, TimeInput } from '@mantine/dates';
import { useMergedRef } from '@mantine/hooks';
import {
  dateToLocalText,
  fromWallTime,
  getCommonDates,
  localMoment,
  parseLocalText,
  wallTime,
} from '@microquant/model/core/utils/date-utils';
import moment from 'moment';

import { dayFormat, timeFormat, useDatesSettings } from '../i18n/dates.ts';
import { calendarLabels, useCalendarKeys } from './calendar-keys.ts';
import CustomButton from './CustomButton.tsx';
import CustomIcon from './CustomIcon.tsx';
import CustomTextInput from './CustomTextInput.tsx';

interface CustomDateTimeProps
  extends Omit<
    React.ComponentPropsWithoutRef<'input'>,
    'size' | 'value' | 'onChange'
  > {
  label?: React.ReactNode;
  placeholder?: string | undefined;
  value?: Date | null;
  onChange?(value: Date | null): void;
  disabled?: boolean;
  required?: boolean;
  variant?: 'default' | 'unstyled' | 'filled';
  styles?: TextInputProps['styles'];
  enableRightSection?: boolean;
  size?: MantineSize;
  error?: string | null;
  readOnly?: boolean;
  w?: MantineStyleProps['w'];
  /**
   * The IANA time zone it shows and reads times in, such as 'UTC', instead of the one chosen in
   * Settings, or the browser's where that is "Automatic".
   */
  timeZone?: string;
}

const CustomDateTime = forwardRef<HTMLInputElement, CustomDateTimeProps>(
  (
    {
      label,
      placeholder: initPlaceholder,
      value: initValue,
      onChange: initOnChange,
      disabled,
      required,
      variant,
      enableRightSection = true,
      styles,
      size,
      readOnly,
      w,
      timeZone: zone,
      onBlur: onFieldBlur,
      ...props
    },
    ref
  ) => {
    const timeZone = zone ?? localeTimeZone();
    // The day and time as the chosen formats write them, and the calendar in the chosen language
    //
    const datesSettings = useDatesSettings();
    const COMMON_DATE_TIME_FORMAT = `${dayFormat()} ${timeFormat()}`;
    const [internalValue, setInternalValue] = useState(initValue);
    const value = initOnChange ? initValue : internalValue;
    const onChange = initOnChange ? initOnChange : setInternalValue;
    const [textValue, setTextValue] = useState(
      dateToLocalText(initValue, COMMON_DATE_TIME_FORMAT, timeZone)
    );
    const defaultTimeValue = value
      ? dateToLocalText(value, 'HH:mm:ss', timeZone)
      : '12:00';
    const [timeValue, setTimeValue] = useState(defaultTimeValue);
    const [opened, setOpened] = useState(false);
    const placeholder = initPlaceholder
      ? initPlaceholder
      : COMMON_DATE_TIME_FORMAT.replace(/ A$/, '').toLowerCase();
    const commonDates = getCommonDates(true, timeZone);
    // The text last sent, which Tab sends as it leaves the field, so its blur doesn't send it again
    const sent = useRef<string | null>(null);
    // The time typed or pasted, once the user is done with it: a time is sent, an emptied field
    // clears the value, as the clear button does, and other text goes back to the field's time,
    // so an invalid date is never sent
    const commit = () => {
      if (textValue === sent.current) return;
      if (textValue.trim() === '') {
        if (value != null) {
          sent.current = textValue;
          onChange(null);
        }
        return;
      }
      const newDate = parseLocalText(textValue, COMMON_DATE_TIME_FORMAT, timeZone);
      if (!Number.isNaN(newDate.getTime()) && newDate.getTime() !== value?.getTime()) {
        sent.current = textValue;
        onChange(newDate);
      } else {
        setTextValue(dateToLocalText(value, COMMON_DATE_TIME_FORMAT, timeZone));
      }
    };
    // The calendar and time under the field, which the focus may move to without leaving its time
    const keys = useCalendarKeys({ opened, setOpened, beforeCalendar: commit });
    const { dropdown } = keys;
    const fieldRef = useMergedRef(ref, keys.field);

    useEffect(() => {
      setTextValue(
        dateToLocalText(initValue, COMMON_DATE_TIME_FORMAT, timeZone)
      );
      setTimeValue(defaultTimeValue);
    }, [initValue, defaultTimeValue, timeZone, COMMON_DATE_TIME_FORMAT]);

    return (
      <Popover
        opened={opened}
        onChange={(o) => {
          if (readOnly) return;
          setOpened(o);
        }}
        withinPortal
        position="bottom-start"
        // The calendar's own keys close it, back to the field
        closeOnEscape={false}
      >
        <Popover.Target>
          <CustomTextInput
            ref={fieldRef}
            {...keys.fieldProps}
            readOnly={readOnly}
            placeholder={placeholder}
            label={label}
            value={textValue}
            disabled={disabled}
            variant={variant}
            styles={styles}
            w={w}
            onChange={(e) => {
              sent.current = null;
              setTextValue(e.currentTarget.value);
            }}
            onFocus={() => {
              if (readOnly) return;

              if (keys.showsOnFocus()) setOpened(true);
            }}
            // Leaving the field takes what it holds, as Enter does, unless the focus goes to the
            // calendar or the time under it
            onBlur={(e: FocusEvent<HTMLInputElement>) => {
              if (!readOnly && !dropdown.current?.contains(e.relatedTarget as Node | null)) {
                commit();
              }
              onFieldBlur?.(e);
            }}
            onKeyDown={(e) => {
              if (readOnly) return;

              if (keys.onFieldKeyDown(e)) return;
              if (e.key == 'Tab' || e.key == 'Enter') {
                setOpened(false);
                commit();
              }
            }}
            rightSection={
              value &&
              enableRightSection &&
              !disabled &&
              !readOnly && (
                <ActionIcon
                  onClick={() => onChange(null)}
                  aria-label={t('Clear date')}
                >
                  <CustomIcon icon="tabler:x" size="sm" />
                </ActionIcon>
              )
            }
            required={required}
            size={size}
            {...props}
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
                // The day as YYYY-MM-DD in the chosen time zone, not as a local Date, which can't
                // hold a time the browser's clock skips
                value={value ? dateToLocalText(value, 'YYYY-MM-DD', timeZone) : null}
                defaultDate={
                  value ? dateToLocalText(value, 'YYYY-MM-DD', timeZone) : undefined
                }
                onChange={(newDay) => {
                  if (newDay == null) {
                    onChange(null);
                  } else {
                    // The picker gives the day as YYYY-MM-DD: the day's start in the chosen time zone
                    onChange(
                      fromWallTime(moment.utc(newDay, 'YYYY-MM-DD').valueOf(), timeZone)
                    );
                  }
                }}
                allowDeselect
                ariaLabels={calendarLabels()}
              />
            </DatesProvider>

            <Button.Group>
              <CustomButton
                size="xs"
                variant={
                  value &&
                  localMoment(value, timeZone).isSame(commonDates.today, 'day')
                    ? 'filled'
                    : 'default'
                }
                onClick={() => onChange(commonDates.today)}
              >
                {t('Today')}
              </CustomButton>
              <CustomButton
                size="xs"
                variant={
                  value &&
                  localMoment(value, timeZone).isSame(
                    commonDates.daysAgo1,
                    'day'
                  )
                    ? 'filled'
                    : 'default'
                }
                onClick={() => onChange(commonDates.daysAgo1)}
              >
                {t('T-1')}
              </CustomButton>
              <CustomButton
                size="xs"
                variant={
                  value &&
                  localMoment(value, timeZone).isSame(
                    commonDates.weeksAgo1,
                    'day'
                  )
                    ? 'filled'
                    : 'default'
                }
                onClick={() => onChange(commonDates.weeksAgo1)}
              >
                {t('T-1W')}
              </CustomButton>
              <CustomButton
                size="xs"
                variant={
                  value &&
                  localMoment(value, timeZone).isSame(
                    commonDates.monthsAgo1,
                    'day'
                  )
                    ? 'filled'
                    : 'default'
                }
                onClick={() => onChange(commonDates.monthsAgo1)}
              >
                {t('T-1M')}
              </CustomButton>
              <CustomButton
                size="xs"
                variant={
                  value &&
                  localMoment(value, timeZone).isSame(
                    commonDates.monthsAgo12,
                    'day'
                  )
                    ? 'filled'
                    : 'default'
                }
                onClick={() => onChange(commonDates.monthsAgo12)}
              >
                {t('T-1Y')}
              </CustomButton>
            </Button.Group>
            <TimeInput
              withSeconds
              w="100%"
              label={t('Time')}
              value={timeValue}
              onChange={(e) => {
                setTimeValue(e.target.value);
              }}
              styles={(theme) => ({
                input: {
                  '&:focus-within': {
                    borderColor:
                      timeValue == defaultTimeValue
                        ? undefined
                        : theme.colors.yellow[3],
                  },
                },
              })}
              onBlur={() => setTimeValue(defaultTimeValue)}
              onKeyDown={(e) => {
                if (e.key == 'Tab' || e.key == 'Enter') {
                  // The time is set on the day's wall clock in the chosen time zone, in a UTC
                  // moment's fields, so a time the browser's clock skips is still the one typed
                  //
                  const day = moment
                    .utc(wallTime(value ?? new Date(), timeZone))
                    .startOf('day');
                  // HH:mm reads as HH:mm:00, and a time that isn't one sends nothing
                  const [hours, minutes, seconds = 0] = timeValue
                    .split(':')
                    .map((part) => (part.trim() === '' ? NaN : Number(part)));
                  if (
                    hours !== undefined &&
                    minutes !== undefined &&
                    [hours, minutes, seconds].every(Number.isInteger)
                  ) {
                    day.set({ hours, minutes, seconds });

                    onChange(fromWallTime(day.valueOf(), timeZone));
                  }
                }
              }}
            />
          </Flex>
        </Popover.Dropdown>
      </Popover>
    );
  }
);
CustomDateTime.displayName = 'CustomDateTime';

export default CustomDateTime;
