import type { ChangeEvent } from 'react';
import { Autocomplete, Textarea } from '@mantine/core';
import CustomJsonInput from '@microquant/ui-kit/core/custom/CustomJsonInput.tsx';
import CustomTextInput from '@microquant/ui-kit/core/custom/CustomTextInput.tsx';
import { CustomRichTextEditorInput } from '@microquant/widgets/shared/custom/CustomRichTextEditor.tsx';

import type { RenderInput } from './field-input-types.ts';

// The inputs of text: a line, an area, JSON, rich text and a line with suggestions

export const textInput: RenderInput = ({ field, value, defaultValue, common, onChange }) => (
  <CustomTextInput
    {...common}
    value={(value as string) ?? defaultValue}
    onChange={(e: ChangeEvent<HTMLInputElement>) => {
      onChange(e.currentTarget.value);
    }}
    placeholder={field.placeholder}
    withAsterisk={field.required}
  />
);

export const textArea: RenderInput = ({ field, value, defaultValue, common, onChange }) => (
  <Textarea
    {...common}
    value={(value as string) ?? defaultValue}
    onChange={(e: ChangeEvent<HTMLTextAreaElement>) => {
      onChange(e.currentTarget.value);
    }}
    placeholder={field.placeholder}
    autosize
    maxRows={4}
    withAsterisk={field.required}
  />
);

export const jsonInput: RenderInput = ({ field, value, defaultValue, common, onChange }) => (
  <CustomJsonInput
    {...common}
    value={(value as string) ?? defaultValue}
    onChange={(newJson: string) => onChange(newJson)}
    placeholder={field.placeholder}
    withAsterisk={field.required}
  />
);

export const richTextInput =
  (valueFormat: 'markdown' | 'html'): RenderInput =>
  ({ field, value, defaultValue, common, onChange }) => (
    <CustomRichTextEditorInput
      {...common}
      value={(value as string) ?? defaultValue}
      onChange={(newValue: string) => onChange(newValue)}
      required={field.required}
      valueFormat={valueFormat}
    />
  );

export const autocompleteInput: RenderInput = ({
  field,
  value,
  defaultValue,
  common,
  onChange,
}) => (
  <Autocomplete
    {...common}
    key={field.label}
    value={(value as string) ?? defaultValue}
    onChange={(value) => {
      onChange(value);
    }}
    data={field.options}
    placeholder={field.placeholder}
    required={field.required}
  />
);
