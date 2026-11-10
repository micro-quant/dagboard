import { t } from '@microquant/model/core/i18n/locale';
import {
  ActionIcon,
  Autocomplete,
  Group,
  Space,
  Switch,
  Tooltip,
} from '@mantine/core';
import type {
  EntryChangeProps,
  ParsedScalarMapEntry,
} from '@microquant/model/core/custom/ScalarMapInput/ScalarMapInput.types';
import type {
  Any,
  ScalarMapValueTypes,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';

import { REMOVE_ICON } from '../../utils/constants.ts';
import CustomDateTime from '../CustomDateTime.tsx';
import CustomIconWrapper from '../CustomIcon.tsx';
import CustomNumberInput from '../CustomNumberInput.tsx';

interface ScalarMapInputEntryProps {
  entry: ParsedScalarMapEntry;
  entryIdx: number;
  handleEntryChange: (props: EntryChangeProps) => void;
  handleRemoveEntry: (entryIdx: number) => void;
  disableKeys?: boolean;
  disableValues?: boolean;
  allowRemoveEntry?: boolean;
  valueSuggestions: string[];
  valueType: ScalarMapValueTypes;
  readOnly: boolean;
  dataAutofocus?: boolean;
}

const DESCRIMINATOR = ' - ';

export const ScalarMapInputEntry = ({
  entry: { key, value, keyError, valueError },
  entryIdx,
  handleEntryChange,
  handleRemoveEntry,
  disableKeys,
  disableValues,
  allowRemoveEntry,
  valueSuggestions,
  valueType,
  readOnly,
  dataAutofocus = false,
}: ScalarMapInputEntryProps) => (
  <Group wrap="nowrap" gap={0} align="flex-start">
    <Group wrap="nowrap" gap="xs" align="flex-start" w="100%">
      <Autocomplete
        // Its name, as the entry shows no label: which entry's key it is
        aria-label={t('Key {number}', { number: entryIdx + 1 })}
        value={key}
        onChange={(newVal) =>
          handleEntryChange({ entryIdx, keyOrValue: 'key', newData: newVal })
        }
        size="xs"
        disabled={disableKeys}
        error={keyError}
        readOnly={readOnly}
        w="100%"
        {...(dataAutofocus ? { 'data-autofocus': true } : {})}
      />

      {DESCRIMINATOR}

      {(valueType === 'str' || valueType === 'bytes') && (
        <Autocomplete
          aria-label={t('Value {number}', { number: entryIdx + 1 })}
          value={valueType === 'bytes' ? ((value as Any | null)?.value ?? '') : (value as string)}
          w="100%"
          onChange={(newVal) =>
            handleEntryChange({
              entryIdx,
              keyOrValue: 'value',
              // bytes stay an Any, of the base64 typed, with the type they had
              newData:
                valueType === 'bytes'
                  ? { typeRef: (value as Any | null)?.typeRef ?? '', value: newVal }
                  : newVal,
            })
          }
          size="xs"
          disabled={disableValues}
          data={valueSuggestions}
          error={valueError}
          readOnly={readOnly}
        />
      )}

      {valueType === 'int' && (
        <CustomNumberInput
          aria-label={t('Value {number}', { number: entryIdx + 1 })}
          value={value as number}
          w="100%"
          onChange={(num) =>
            handleEntryChange({
              entryIdx,
              keyOrValue: 'value',
              newData: num ?? NaN,
            })
          }
          // A whole-number field, which refuses 1.5 or 1e-5 rather than sending it as an int
          allowDecimal={false}
          size="xs"
          disabled={disableValues}
          error={valueError}
          readOnly={readOnly}
        />
      )}

      {valueType === 'float' && (
        <CustomNumberInput
          aria-label={t('Value {number}', { number: entryIdx + 1 })}
          value={value as number}
          w="100%"
          onChange={(num) =>
            handleEntryChange({
              entryIdx,
              keyOrValue: 'value',
              newData: num ?? NaN,
            })
          }
          allowDecimal
          precision={12}
          step={0.01}
          size="xs"
          disabled={disableValues}
          error={valueError}
          readOnly={readOnly}
        />
      )}

      {valueType === 'bool' && (
        <Switch
          aria-label={t('Value {number}', { number: entryIdx + 1 })}
          checked={value as boolean}
          onChange={(e) => {
            if (readOnly) return;

            handleEntryChange({
              entryIdx,
              keyOrValue: 'value',
              newData: e.currentTarget.checked,
            });
          }}
          size="sm"
          w="100%"
          disabled={disableValues}
          error={valueError}
          style={{
            alignSelf: keyError ? 'flex-start' : 'center',
            position: keyError ? 'relative' : undefined,
            top: keyError ? 4 : undefined,
          }}
          styles={{
            labelWrapper: {
              justifyContent: 'center',
            },
            error: {
              margin: 0,
            },
          }}
        />
      )}

      {valueType === 'datetime' && (
        <CustomDateTime
          aria-label={t('Value {number}', { number: entryIdx + 1 })}
          w="100%"
          value={value as Date}
          onChange={(date) =>
            handleEntryChange({
              entryIdx,
              keyOrValue: 'value',
              newData: date,
            })
          }
          size="xs"
          disabled={disableValues}
          error={valueError}
          readOnly={readOnly}
        />
      )}
    </Group>

    {allowRemoveEntry && !readOnly ? (
      <Tooltip label={t('Remove entry')}>
        <ActionIcon
          onClick={() => handleRemoveEntry(entryIdx)}
          aria-label={t('Remove entry')}
          data-remove-entry
        >
          <CustomIconWrapper icon={REMOVE_ICON} size="xxs" />
        </ActionIcon>
      </Tooltip>
    ) : (
      <Space w="xs" />
    )}
  </Group>
);
