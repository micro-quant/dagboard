import { t } from '@microquant/model/core/i18n/locale';
import React, {
  forwardRef,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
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
  dateToUtcText,
  getCommonDates,
  pickerDayToUtc,
  utcDay,
  utcToPickerDay,
} from '@microquant/model/core/utils/date-utils';
import { mapValues } from 'lodash-es';
import moment from 'moment';

import { dayFormat, useDatesSettings } from '../i18n/dates.ts';
import { calendarLabels, useCalendarKeys } from './calendar-keys.ts';
import CustomButton from './CustomButton.tsx';
import CustomIcon from './CustomIcon.tsx';
import CustomTextInput from './CustomTextInput.tsx';

/**
 * The day typed in the field, in the chosen formats' order or as ISO's YYYY-MM-DD, as the
 * field carries a day: its start in UTC, so it's the same day in any time zone. Empty text
 * is no day, and text that isn't a date is undefined.
 */
function parseDayText(text: string, format = dayFormat()): Date | null | undefined {
  if (text.trim() === '') return null;
  const iso = moment.utc(text.trim(), 'YYYY-MM-DD', true);
  const day = iso.isValid() ? iso : moment.utc(text.trim(), format);
  return day.isValid() ? day.toDate() : undefined;
}
interface CustomDateProps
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
  readOnly?: boolean;
  variant?: 'default' | 'unstyled' | 'filled';
  styles?: TextInputProps['styles'];
  enableRightSection?: boolean;
  error?: string | null;
}

const CustomDate = forwardRef<HTMLInputElement, CustomDateProps>(
  (
    {
      label,
      value: initValue,
      onChange: initOnChange,
      disabled,
      required,
      readOnly,
      variant = 'default',
      enableRightSection = true,
      styles,
      onBlur: onFieldBlur,
      ...props
    },
    ref
  ) => {
    // ** local state ** //
    // The day as the chosen formats write it, and the calendar in the chosen language
    const format = dayFormat();
    const datesSettings = useDatesSettings();
    const [internalValue, setInternalValue] = useState(initValue);
    const [textValue, setTextValue] = useState(
      dateToUtcText(initValue, format)
    );
    const [opened, setOpened] = useState(false);

    // ** local vars ** //
    const value = initOnChange ? initValue : internalValue;
    // The days the buttons pick: today and before, in the chosen time zone, each as the field
    // carries a day, its start in UTC
    const commonDates = mapValues(getCommonDates(true), utcDay);

    // The text last sent, which Tab sends as it leaves the field, so its blur doesn't send it again
    const sent = useRef<string | null>(null);
    // The day typed or pasted, once the user is done with it: a date is sent, and other text goes
    // back to the field's day
    const commit = () => {
      if (textValue === sent.current) return;
      const typed = parseDayText(textValue, format);
      if (typed !== undefined && typed?.getTime() !== value?.getTime()) {
        sent.current = textValue;
        onChange(typed);
      } else {
        setTextValue(dateToUtcText(value, format));
      }
    };
    // The calendar under the field, which the focus may move to without leaving the field's day
    const keys = useCalendarKeys({ opened, setOpened, beforeCalendar: commit });
    const { dropdown } = keys;
    const fieldRef = useMergedRef(ref, keys.field);

    const variableProps = readOnly
      ? { onBlur: onFieldBlur }
      : {
          onChange: (e: ChangeEvent<HTMLInputElement>) => {
            sent.current = null;
            setTextValue(e.currentTarget.value);
          },
          onFocus: () => {
            if (keys.showsOnFocus()) setOpened(true);
          },
          // Leaving the field takes what it holds, as Enter does, unless the focus goes to the
          // calendar, whose day then takes its place
          onBlur: (e: FocusEvent<HTMLInputElement>) => {
            if (!dropdown.current?.contains(e.relatedTarget as Node | null)) {
              commit();
            }
            onFieldBlur?.(e);
          },
          onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
            if (keys.onFieldKeyDown(e)) return;
            if (e.key == 'Tab' || e.key == 'Enter') {
              setOpened(false);
              commit();
            }
          },
          rightSection: value && enableRightSection && !disabled && (
            <ActionIcon
              onClick={() => onChange(null)}
              aria-label={t('Clear date')}
            >
              <CustomIcon icon="tabler:x" size="sm" />
            </ActionIcon>
          ),
        };

    // ** handlers ** //
    const onChange = initOnChange ? initOnChange : setInternalValue;

    // ** effects ** //
    useEffect(() => {
      setTextValue(dateToUtcText(initValue, format));
    }, [initValue, format]);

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
            placeholder={t('Date')}
            label={label}
            value={textValue}
            disabled={disabled}
            {...variableProps}
            required={required}
            variant={variant}
            styles={styles}
            readOnly={readOnly}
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
                // The day as YYYY-MM-DD, not as a local Date, whose midnight doesn't exist on a
                // day the browser's clock skips it
                value={value ? utcToPickerDay(value) : null}
                defaultDate={value ? utcToPickerDay(value) : undefined}
                onChange={(newDay) => {
                  // The picker gives the day as YYYY-MM-DD: the field carries its start in UTC
                  onChange(newDay == null ? null : pickerDayToUtc(newDay));
                }}
                allowDeselect
                ariaLabels={calendarLabels()}
              />
            </DatesProvider>

            <Button.Group>
              <CustomButton
                size="xs"
                variant={
                  value?.getTime() === commonDates.today.getTime()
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
                  value?.getTime() === commonDates.daysAgo1.getTime()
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
                  value?.getTime() === commonDates.weeksAgo1.getTime()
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
                  value?.getTime() === commonDates.monthsAgo1.getTime()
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
                  value?.getTime() === commonDates.monthsAgo12.getTime()
                    ? 'filled'
                    : 'default'
                }
                onClick={() => onChange(commonDates.monthsAgo12)}
              >
                {t('T-1Y')}
              </CustomButton>
            </Button.Group>
          </Flex>
        </Popover.Dropdown>
      </Popover>
    );
  }
);
CustomDate.displayName = 'CustomDate';

export default CustomDate;
