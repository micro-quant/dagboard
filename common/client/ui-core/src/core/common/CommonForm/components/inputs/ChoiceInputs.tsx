import { t } from '@microquant/model/core/i18n/locale';
import type { ChangeEvent } from 'react';
import { Checkbox, Group, Input, Select, Switch } from '@mantine/core';
import {
  CustomMultiSelect,
  type CustomComboboxItem,
} from '@microquant/ui-kit/core/custom/CustomMultiSelect.tsx';
import CustomSegmentedControl from '@microquant/ui-kit/core/custom/CustomSegmentedControl.tsx';
import CustomSelect from '@microquant/ui-kit/core/custom/CustomSelect.tsx';

import {
  multiSelectOptions,
  preventsDeselect,
  selectOptions,
} from '../field-options.ts';
import type { RenderInput } from './field-input-types.ts';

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
  <Select
    {...common}
    value={(value as string) ?? defaultValue}
    onChange={(newVal) => onChange(newVal)}
    data={field.options as CustomComboboxItem[]}
    placeholder={field.placeholder}
    allowDeselect={field.allowDeselect}
    withAsterisk={field.required}
    required={field.required}
    searchable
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

// A segmented control shows its label above it, in a wrapper, and is disabled and read-only by
// itself
export const segmentedControl: RenderInput = ({
  field,
  value,
  defaultValue,
  common,
  onChange,
}) => {
  const { disabled, readOnly, ...wrapperProps } = common;
  return (
    <Input.Wrapper {...wrapperProps}>
      <CustomSegmentedControl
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
};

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
