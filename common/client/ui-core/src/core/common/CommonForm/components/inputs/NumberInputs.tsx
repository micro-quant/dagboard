import { useId } from 'react';
import { Input, Slider } from '@mantine/core';
import CustomFloatMultiSelect from '@microquant/ui-kit/core/custom/CustomFloatMultiSelect.tsx';
import CustomNumberInput from '@microquant/ui-kit/core/custom/CustomNumberInput.tsx';
import { wrapperErrorId } from '@microquant/ui-kit/core/utils/input-error.ts';

import { numberMultiSelectOptions } from '../field-options.ts';
import type { FieldInputProps, RenderInput } from './field-input-types.ts';

// The inputs of numbers: a box, a slider and a multi-select

const NUMBER_FORMATS = {
  int: { allowDecimal: false, precision: 0, step: 1 },
  float: { allowDecimal: true, precision: 12, step: 0.01 },
} as const;

export const numberInput =
  (format: keyof typeof NUMBER_FORMATS): RenderInput =>
  ({ field, value, defaultValue, common, onChange }) => {
    const { allowDecimal, precision, step } = NUMBER_FORMATS[format];
    return (
      <CustomNumberInput
        {...common}
        value={(value as number) ?? defaultValue}
        onChange={(num: string | number) => {
          onChange(num);
        }}
        placeholder={field.placeholder}
        required={field.required}
        allowDecimal={allowDecimal}
        precision={precision}
        step={field.step ?? step}
        withAsterisk={field.required}
      />
    );
  };

// A slider shows its label above it, in a wrapper, and is disabled by itself. Its thumb, the
// element with the slider role, isn't the wrapper's field, so it names itself by the wrapper's
// label and points at the wrapper's error
export const sliderInput: RenderInput = (props) => <SliderField {...props} />;

function SliderField({
  field,
  value,
  defaultValue,
  common,
  readOnly,
  onChange,
}: FieldInputProps) {
  const { disabled, ...wrapperProps } = common;
  // Mantine gives the wrapper's label the id <id>-label, and its error <id>-error
  const id = useId();
  return (
    <Input.Wrapper {...wrapperProps} id={id} labelElement="div">
      <Slider
        label={(val) => val}
        defaultValue={(value as number) ?? defaultValue}
        onChangeEnd={(value) => onChange(value)}
        min={field.min}
        max={field.max}
        step={field.step}
        disabled={disabled}
        // read-only, it can't leave its value
        marks={readOnly ? [{ value: value as number }] : undefined}
        restrictToMarks={readOnly}
        thumbProps={{
          'aria-labelledby': common.label ? `${id}-label` : undefined,
          'aria-describedby': wrapperErrorId(id, common.error),
          'aria-invalid': common.error ? true : undefined,
        }}
      />
    </Input.Wrapper>
  );
}

export const numberMultiSelect: RenderInput = ({
  field,
  value,
  defaultValue,
  common,
  onChange,
}) => {
  const values = (value as number[]) ?? (defaultValue as number[]);
  return (
    <CustomFloatMultiSelect
      {...common}
      value={values}
      onChange={(newArr) => onChange(newArr)}
      data={numberMultiSelectOptions(field.options, values)}
      placeholder={field.placeholder}
      creatable={field.creatable ?? true}
      required={field.required}
    />
  );
};
