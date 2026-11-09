import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import {
  ActionIcon,
  Box,
  Fieldset,
  Input,
  Stack,
  Tooltip,
} from '@mantine/core';
import type {
  ScalarMap,
  ScalarMapValueTypes,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { isEqual } from 'lodash-es';
import { type ItemProps, Virtuoso } from 'react-virtuoso';

import { ADD_ICON, cv } from '../../utils/constants.ts';
import { wrapperErrorId } from '../../utils/input-error.ts';
import CustomIconWrapper from '../CustomIcon.tsx';
import { useOnBlur } from './hooks/useOnBlur.ts';
import { useScalarMap } from './hooks/useScalarMap.ts';
import { ScalarMapInputEntry } from './ScalarMapInputEntry.tsx';

export interface ScalarMapInputProps {
  value: ScalarMap;
  onChange: (value: ScalarMap) => void;
  onBlur?: () => void;
  error?: ReactNode;
  label?: ReactNode;
  disabled?: boolean;
  disableKeys?: boolean;
  disableValues?: boolean;
  allowAddEntry?: boolean;
  allowRemoveEntry?: boolean;
  valueSuggestions?: string[];
  valueType?: ScalarMapValueTypes;
  readOnly?: boolean;
  'data-autofocus'?: boolean;

  /* 
  /  apply this prop when using the STRING_MAP_VALIDATION_METHODS.uniqueKeys
  /  this will tell the component to validate the individual entries internally
  /  and will display the error on the specific input component where the error occurred
  */
  uniqueKeys?: boolean;
}

const INPUT_HEIGHT = 30;
const ROW_HEIGHT = INPUT_HEIGHT + 10;
const MAX_LIST_HEIGHT = 300;

export const ScalarMapInput = ({
  value,
  onChange,
  onBlur,
  label,
  error,
  disabled,
  disableKeys,
  disableValues,
  allowAddEntry = true,
  allowRemoveEntry = true,
  valueSuggestions = [],
  valueType = 'str',
  uniqueKeys = true,
  readOnly = false,
  'data-autofocus': dataAutofocus = false,
}: ScalarMapInputProps) => {
  // ** global state ** //

  // ** local state ** //
  const { entries, onEntryChange, onAdd, onRemove, commit } = useScalarMap({
    value,
    valueType,
    uniqueKeys,
    onCommit: onChange,
  });

  // The wrapper's id, for its error text, which describes the group
  const wrapperId = useId();

  // The entries' list and Add new entry, where the focus goes once the last entry's Remove entry
  // goes with it
  const listRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);

  const inputTouchedRef = useRef<boolean>(false);
  const prevValueRef = useRef<ScalarMap>(value);

  const fieldsetRef = useOnBlur(() => {
    commit();
    inputTouchedRef.current = true;
  }, [entries, onBlur, commit]);

  // ** local vars ** //
  const listHeight = Math.min(entries.length * ROW_HEIGHT, MAX_LIST_HEIGHT);

  // ** handlers ** //
  // The entries are drawn by their place, so removing one keeps the focus on the Remove entry of
  // the one that moves into its place. Removing the last one takes its button with it, and the
  // focus would fall to the page, where a screen reader loses its place: it goes to the Remove
  // entry of the entry now last, else to Add new entry
  const removeEntry = (idx: number) => {
    flushSync(() => onRemove(idx));
    const focused = document.activeElement;
    if (focused !== null && focused !== document.body) return;
    const removes =
      listRef.current?.querySelectorAll<HTMLElement>('[data-remove-entry]') ??
      [];
    (removes[removes.length - 1] ?? addRef.current)?.focus();
  };

  // ** effects ** //
  useEffect(() => {
    if (inputTouchedRef.current && !isEqual(value, prevValueRef.current)) {
      prevValueRef.current = value;
      onBlur?.();
    }
  }, [value, onBlur, commit]);

  return (
    <Input.Wrapper id={wrapperId} error={error}>
      <Fieldset
        ref={fieldsetRef}
        legend={label}
        aria-describedby={wrapperErrorId(wrapperId, error)}
        disabled={disabled}
        w="100%"
        styles={{
          root: {
            borderColor: error ? cv.error : undefined,
          },
          legend: {
            color: error ? cv.error : undefined,
          },
        }}
      >
        <Stack gap="xs" h="100%">
          <Box ref={listRef} style={{ height: listHeight }}>
            <Virtuoso
              data={entries}
              style={{ height: '100%', width: '100%' }}
              components={{
                Item: RowWrapper,
              }}
              itemContent={(index, entry) => (
                <ScalarMapInputEntry
                  entry={entry}
                  entryIdx={index}
                  handleEntryChange={onEntryChange}
                  handleRemoveEntry={removeEntry}
                  disableKeys={disableKeys}
                  disableValues={disableValues}
                  allowRemoveEntry={allowRemoveEntry}
                  valueSuggestions={valueSuggestions}
                  valueType={valueType}
                  readOnly={readOnly}
                  dataAutofocus={dataAutofocus}
                />
              )}
            />
          </Box>

          {allowAddEntry && !readOnly && (
            <Tooltip label={t('Add new entry')}>
              <ActionIcon
                ref={addRef}
                onClick={onAdd}
                aria-label={t('Add new entry')}
                {...(dataAutofocus ? { 'data-autofocus': true } : {})}
              >
                <CustomIconWrapper icon={ADD_ICON} />
              </ActionIcon>
            </Tooltip>
          )}
        </Stack>
      </Fieldset>
    </Input.Wrapper>
  );
};

// The list's row, which only spaces the entry that itemContent draws, whatever its type
const RowWrapper = (props: ItemProps<unknown>) => <Box {...props} pb="xs" />;
