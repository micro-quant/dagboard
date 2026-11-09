import { t } from '@microquant/model/core/i18n/locale';
import { useId, type ChangeEvent } from 'react';
import { Checkbox, Group, Input, Switch } from '@mantine/core';
import { SearchableSelect } from '@microquant/ui-kit/core/custom/SearchableSelect.tsx';
import {
  CustomMultiSelect,
  type CustomComboboxItem,
} from '@microquant/ui-kit/core/custom/CustomMultiSelect.tsx';
import CustomSegmentedControl from '@microquant/ui-kit/core/custom/CustomSegmentedControl.tsx';
import CustomSelect from '@microquant/ui-kit/core/custom/CustomSelect.tsx';
import { wrapperErrorId } from '@microquant/ui-kit/core/utils/input-error.ts';

import {
  multiSelectOptions,
  preventsDeselect,
  selectOptions,
} from '../field-options.ts';
import type { FieldInputProps, RenderInput } from './field-input-types.ts';

// The inputs of choices: selects, a segmented control, a switch and checkboxes

export const selectInput: RenderInput = ({ field, value, defaultValue, common, onChange }) => {
  const selected = (value as string) ?? defaultValue;
  return (
    <CustomSelect
      {...common}
      value={selected as string}
      onChange={(newVal) => onChange(newVal)}
      data={selectOptions(field.options, selected as string)}
      placeholder={field.placeholder}
      preventDeselect={preventsDeselect(field)}
      withAsterisk={field.required}
      creatable={field.creatable ?? true}
    />
  );
};

export const groupedSelect: RenderInput = ({ field, value, defaultValue, common, onChange }) => (
  <SearchableSelect
    {...common}
    value={(value as string) ?? defaultValue}
    onChange={(newVal) => onChange(newVal)}
    data={field.options as CustomComboboxItem[]}
    placeholder={field.placeholder}
    allowDeselect={field.allowDeselect}
    withAsterisk={field.required}
    required={field.required}
    nothingFoundMessage={t('No options found')}
  />
);

export const multiSelect: RenderInput = ({ field, value, defaultValue, common, onChange }) => {
  const values = (value as string[]) || (defaultValue as string[]);
  return (
    <CustomMultiSelect
      {...common}
      value={values}
      onChange={(newArr) => onChange(newArr)}
      data={multiSelectOptions(field.options, values)}
      placeholder={field.placeholder}
      creatable={field.creatable ?? true}
      required={field.required}
    />
  );
};

// A segmented control shows its label above it, in a wrapper, whose label names its group and
// whose error describes it, and is disabled and read-only by itself
export const segmentedControl: RenderInput = (props) => (
  <SegmentedControlField {...props} />
);

function SegmentedControlField({
  field,
  value,
  defaultValue,
  common,
  onChange,
}: FieldInputProps) {
  const { disabled, readOnly, ...wrapperProps } = common;
  // Mantine gives the wrapper's label the id <id>-label, and its error <id>-error
  const id = useId();
  return (
    <Input.Wrapper {...wrapperProps} id={id}>
      <CustomSegmentedControl
        aria-labelledby={`${id}-label`}
        aria-describedby={wrapperErrorId(id, common.error)}
        aria-invalid={common.error ? true : undefined}
        value={(value as string) ?? defaultValue}
        onChange={(value) => {
          onChange(value);
        }}
        data={[...((field.options || []) as CustomComboboxItem[])]}
        disabled={disabled}
        readOnly={readOnly}
      />
    </Input.Wrapper>
  );
}

// HTML checkboxes ignore readOnly, so the switch and the checkboxes ignore a change themselves
// while read-only: https://github.com/orgs/mantinedev/discussions/7131

export const switchInput: RenderInput = ({ value, defaultValue, common, onChange }) => (
  <Switch
    {...common}
    checked={Boolean(value) ?? defaultValue}
    onChange={(e: ChangeEvent<HTMLInputElement>) => {
      if (common.readOnly) return;

      onChange(e.currentTarget.checked);
    }}
  />
);

export const checkbox: RenderInput = ({
  field,
  value,
  defaultValue,
  common,
  readOnly,
  onChange,
}) => (
  <Checkbox
    {...common}
    key={field.label}
    checked={Boolean(value) ?? defaultValue}
    onChange={(e) => {
      if (readOnly) return;

      onChange(e.currentTarget.checked);
    }}
  />
);

export const checkboxGroup: RenderInput = ({
  field,
  value,
  defaultValue,
  common,
  readOnly,
  onChange,
}) => (
  <Checkbox.Group
    {...common}
    value={(value ?? defaultValue) as string[]}
    onChange={(newValues) => {
      if (readOnly) return;

      onChange(newValues);
    }}
    withAsterisk={field.required}
  >
    <Group>
      {(field.options as CustomComboboxItem[])?.map(({ label, value }) => (
        <Checkbox
          data-tour={`form-${label}`}
          key={value}
          label={label}
          value={value}
          disabled={field.disabled}
        />
      ))}
    </Group>
  </Checkbox.Group>
);
