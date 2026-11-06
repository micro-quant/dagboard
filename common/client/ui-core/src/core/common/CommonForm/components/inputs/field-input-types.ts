import type { ReactNode } from 'react';
import type { MantineStyleProps } from '@mantine/core';
import type { FormVariable } from '@microquant/ui-kit/core/common/CommonForm/CommonForm.types.ts';

/** The input a form field shows, chosen from its type and container. */
export type InputType =
  | 'text-input'
  | 'int-input'
  | 'float-input'
  | 'switch'
  | 'json-input'
  | 'select'
  | 'color-input'
  | 'file-input'
  | 'multi-select'
  | 'color-multi-select'
  | 'grouped-select'
  | 'non-input'
  | 'text-area'
  | 'float-slider'
  | 'int-slider'
  | 'segmented-control'
  | 'checkbox'
  | 'auto-complete'
  | 'markdown'
  | 'html'
  | 'date'
  | 'date-time'
  | 'float-multi-select'
  | 'series-table'
  | 'dataframe-table'
  | 'checkbox-group'
  | 'scalar-map'
  | 'multi-map';

/** The props that every input of a form gets: its label, error, state and tour anchor. */
export type CommonInputProps = MantineStyleProps & {
  disabled?: boolean;
  readOnly: boolean;
  label: ReactNode;
  error?: string | null;
  'data-tour': string;
  'data-autofocus'?: boolean;
  onBlur: () => void;
};

/** What an input needs to show a field's value and report a new one. */
export interface FieldInputProps {
  field: FormVariable;
  value: unknown;
  /** The empty value of the field's type, shown while it has no value */
  defaultValue: unknown;
  common: CommonInputProps;
  readOnly: boolean;
  sectionsDefaultClosed?: boolean;
  tableProps?: { footer?: ReactNode; insetHeader?: boolean };
  onChange: (newValue: unknown) => void;
}

/** Draws one kind of input for a field. */
export type RenderInput = (props: FieldInputProps) => ReactNode;
