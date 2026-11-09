import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useId, useRef, useState } from 'react';
import { Group, Input } from '@mantine/core';
import { useDebouncedCallback } from '@mantine/hooks';
import CustomNumberInput from '@microquant/ui-kit/core/custom/CustomNumberInput.tsx';
import CustomSelect from '@microquant/ui-kit/core/custom/CustomSelect.tsx';
import { COMMON_DEBOUNCE } from '@microquant/ui-kit/core/utils/constants.ts';
import { describedBy } from '@microquant/ui-kit/core/utils/DescribedBy.tsx';
import { wrapperErrorId } from '@microquant/ui-kit/core/utils/input-error.ts';

import type { PeriodInputWidgetProps } from './config.ts';

export default function PeriodInputWidget({
  label,
  outputs,
  disabled,
  required,
  onWidgetUpdate,
}: PeriodInputWidgetProps) {
  const text = outputs[''];
  const onChange = useDebouncedCallback((val: string | null) => {
    onWidgetUpdate?.({ ...outputs, '': val });
  }, COMMON_DEBOUNCE);

  return (
    <CustomPeriodInput
      label={label}
      value={text}
      disabled={disabled}
      required={required}
      onChange={onChange}
    />
  );
}

function CustomPeriodInput({
  value,
  label,
  disabled,
  required,
  onChange,
}: {
  value: string | null;
  label?: string;
  disabled?: boolean;
  required?: boolean;
  onChange?: (value: string | null) => void;
}) {
  // ** local state ** //
  const initialParts = isValidPeriodValue(value)
    ? value.match(/^(\d+)([a-zA-Z]+)$/)
    : null;

  const [periodNum, setPeriodNum] = useState<number | undefined>(
    initialParts ? parseInt(initialParts[1]!) : undefined
  );
  const [periodSelect, setPeriodSelect] = useState<string | null>(
    initialParts ? initialParts[2]! : null
  );

  const lastValidValueRef = useRef<string | null>(value);

  // local vars
  // a number the period can't take, which sends no period
  const isBadNumber = periodNum !== undefined && !isPeriodNumber(periodNum);
  const isError = isBadNumber || (required && value === null);
  const errorText = isBadNumber
    ? t('Must be a whole number of at least {min}', { min: MIN_PERIOD })
    : t('This field is required');
  const error = isError ? errorText : undefined;
  // The error shows under both fields, in the wrapper around them, and describes each of them
  const wrapperId = useId();
  const withError = describedBy(wrapperErrorId(wrapperId, error));

  useEffect(() => {
    const newVal =
      periodNum !== undefined && isPeriodNumber(periodNum) && periodSelect !== null
        ? `${periodNum}${periodSelect}`
        : null;

    if (newVal !== lastValidValueRef.current) {
      if (isValidPeriodValue(newVal)) {
        lastValidValueRef.current = newVal;
        onChange?.(newVal);
      } else {
        lastValidValueRef.current = null;
        onChange?.(null);
      }
    }
  }, [periodNum, periodSelect, onChange]);

  return (
    <Input.Wrapper id={wrapperId} error={error} required={required}>
      <Group gap={0} mb={isError ? 5 : undefined}>
        <CustomNumberInput
          label={label}
          width="100px"
          styles={{
            root: { width: '112px' },
            input: { borderTopRightRadius: 0, borderBottomRightRadius: 0 },
          }}
          value={periodNum}
          // the stepper and typing stop at the smallest period
          min={MIN_PERIOD}
          allowNegative={false}
          allowDecimal={false}
          clampBehavior="strict"
          onChange={(newValue) => {
            let newNum: number | undefined;

            if (typeof newValue === 'number') {
              newNum = newValue;
            } else {
              try {
                newNum = parseFloat(newValue);
              } catch {
                // do nothing
              }
            }
            setPeriodNum(isNaN(newNum!) ? undefined : newNum);
          }}
          disabled={disabled}
          required={required}
          error={isError}
          inputContainer={withError}
        />
        <CustomSelect
          // A blank label keeps the unit level with the number, whose label is above it, and the
          // unit takes its name from the period's
          label={label ? ' ' : undefined}
          aria-label={label ? t('{label} unit', { label }) : t('Period unit')}
          data={[
            { value: 'D', label: 'D' },
            { value: 'W', label: 'W' },
            { value: 'M', label: 'M' },
            { value: 'Y', label: 'Y' },
          ]}
          styles={{
            root: { width: '72px' },
            input: {
              borderTopLeftRadius: 0,
              borderBottomLeftRadius: 0,
              borderLeft: 0,
            },
          }}
          value={periodSelect}
          onChange={(val) => setPeriodSelect(val)}
          disabled={disabled}
          required={required}
          // the number's label has the asterisk
          withAsterisk={false}
          error={isError}
          inputContainer={withError}
        />
      </Group>
    </Input.Wrapper>
  );
}

/** The smallest number a period can have: 1, as in 1D. */
const MIN_PERIOD = 1;

function isPeriodNumber(num: number): boolean {
  return Number.isInteger(num) && num >= MIN_PERIOD;
}

function isValidPeriodValue(val: unknown): val is string {
  return typeof val === 'string' && /^\d+[a-zA-Z]+$/.test(val);
}
