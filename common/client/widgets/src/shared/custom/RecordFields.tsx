import { useId, type ReactNode } from 'react';
import {
  Box,
  Input,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Textarea,
} from '@mantine/core';
import CustomDate from '@microquant/ui-kit/core/custom/CustomDate.tsx';
import CustomDateTime from '@microquant/ui-kit/core/custom/CustomDateTime.tsx';
import { CustomFileInput } from '@microquant/ui-kit/core/custom/CustomFileInput.tsx';
import { CustomMultiSelect } from '@microquant/ui-kit/core/custom/CustomMultiSelect.tsx';
import CustomNumberInput from '@microquant/ui-kit/core/custom/CustomNumberInput.tsx';
import CustomSelect from '@microquant/ui-kit/core/custom/CustomSelect.tsx';
import CustomTextInput from '@microquant/ui-kit/core/custom/CustomTextInput.tsx';
import { wrapperErrorId } from '@microquant/ui-kit/core/utils/input-error.ts';

import {
  fieldLabel,
  isFile,
  type Field,
  type FieldValue,
  type FormRecord,
} from '../utils/record.ts';

interface RecordFieldsProps {
  fields: readonly Field[];
  record: FormRecord;
  /** The errors to show, by field name. */
  errors: Record<string, string | undefined>;
  onChange: (name: string, value: FieldValue) => void;
  disabled: boolean;
  /** One or two columns, a textarea taking both. */
  columns: number;
  /**
   * The time zone its datetime fields show and are entered in, instead of the one chosen in
   * Settings, or the browser's where that is "Automatic": the Card's, so that its form shows the
   * times it shows.
   */
  timeZone?: string;
}

/**
 * A record's fields, each with the control of its type that the input widgets use, so that they
 * look and check the same: in sections, by their `section`, those without one first.
 */
export function RecordFields({
  fields,
  record,
  errors,
  onChange,
  disabled,
  columns,
  timeZone,
}: RecordFieldsProps) {
  const sections = [...new Set(fields.map(({ section }) => section ?? ''))];
  return (
    <Stack gap="md">
      {sections.map((section) => (
        <Stack key={section} gap="xs">
          {section !== '' && (
            <Text fw={600} size="sm">
              {section}
            </Text>
          )}
          <SimpleGrid cols={columns} spacing="sm" verticalSpacing="xs">
            {fields
              .filter((field) => (field.section ?? '') === section)
              .map((field) => (
                <Box
                  key={field.name}
                  data-field={field.name}
                  style={
                    field.type === 'textarea'
                      ? { gridColumn: '1 / -1' }
                      : undefined
                  }
                >
                  <FieldControl
                    field={field}
                    value={record[field.name] ?? null}
                    error={errors[field.name]}
                    onChange={(value) => onChange(field.name, value)}
                    // an index column names the record, so it isn't edited
                    disabled={disabled || !!field.index}
                    timeZone={timeZone}
                  />
                  {field.help && (
                    <Text size="xs" c="dimmed" mt={2}>
                      {field.help}
                    </Text>
                  )}
                </Box>
              ))}
          </SimpleGrid>
        </Stack>
      ))}
    </Stack>
  );
}

function FieldControl({
  field,
  value,
  error,
  onChange,
  disabled,
  timeZone,
}: {
  field: Field;
  value: FieldValue;
  error: string | undefined;
  onChange: (value: FieldValue) => void;
  disabled: boolean;
  timeZone: string | undefined;
}): ReactNode {
  // The wrapper's label is for the switch's input, which gives a yes/no field's switch its name
  const id = useId();
  const common = {
    label: fieldLabel(field),
    required: field.required,
    disabled,
    error,
  };
  const options = field.options ?? [];
  switch (field.type) {
    case 'number':
    case 'int':
      return (
        <CustomNumberInput
          {...common}
          placeholder={field.placeholder}
          value={typeof value === 'number' ? value : ''}
          onChange={(next) => {
            const number = typeof next === 'number' ? next : parseFloat(next);
            onChange(Number.isNaN(number) ? null : number);
          }}
          allowDecimal={field.type === 'number'}
          precision={field.type === 'number' ? 12 : 0}
          rightSection=" "
        />
      );
    case 'boolean':
      return (
        <Input.Wrapper
          id={id}
          label={common.label}
          required={common.required}
          error={error}
        >
          <Switch
            id={id}
            // The error shows in the wrapper, under the switch, which Mantine ties to no field
            aria-describedby={wrapperErrorId(id, error)}
            aria-invalid={error ? true : undefined}
            size="md"
            disabled={disabled}
            checked={value === true}
            onChange={(e) => onChange(e.currentTarget.checked)}
          />
        </Input.Wrapper>
      );
    case 'date':
      return (
        <CustomDate
          {...common}
          value={value instanceof Date ? value : null}
          onChange={onChange}
        />
      );
    case 'datetime':
      return (
        <CustomDateTime
          {...common}
          value={value instanceof Date ? value : null}
          onChange={onChange}
          timeZone={timeZone}
        />
      );
    case 'select':
      return (
        <CustomSelect
          {...common}
          placeholder={field.placeholder}
          value={typeof value === 'string' ? value : null}
          data={[
            ...options,
            // a value from elsewhere that isn't one of the choices, still shown
            ...(typeof value === 'string' &&
            value !== '' &&
            !options.includes(value)
              ? [value]
              : []),
          ].map((option) => ({ value: option, label: option }))}
          onChange={onChange}
        />
      );
    case 'multiselect': {
      const chosen = Array.isArray(value) ? value : [];
      return (
        <CustomMultiSelect
          {...common}
          placeholder={field.placeholder}
          value={chosen}
          data={[
            ...options,
            ...chosen.filter((choice) => !options.includes(choice)),
          ]}
          onChange={onChange}
        />
      );
    }
    // a bytes column's file, kept as it is unless the user picks another or clears it
    case 'file':
      return (
        <CustomFileInput
          {...common}
          value={isFile(value) ? value : null}
          onChange={onChange}
        />
      );
    case 'textarea':
      return (
        <Textarea
          {...common}
          placeholder={field.placeholder}
          autosize
          minRows={2}
          maxRows={8}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.currentTarget.value)}
        />
      );
    // A string: a line of text
    default:
      return (
        <CustomTextInput
          {...common}
          placeholder={field.placeholder}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.currentTarget.value)}
        />
      );
  }
}
