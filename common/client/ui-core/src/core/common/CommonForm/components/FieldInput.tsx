import type { ReactNode } from 'react';

import {
  colorInput,
  colorMultiSelect,
} from './inputs/ColorInputs.tsx';
import {
  checkbox,
  checkboxGroup,
  groupedSelect,
  multiSelect,
  segmentedControl,
  selectInput,
  switchInput,
} from './inputs/ChoiceInputs.tsx';
import { dateInput, dateTimeInput } from './inputs/DateInputs.tsx';
import type {
  FieldInputProps,
  InputType,
  RenderInput,
} from './inputs/field-input-types.ts';
import { fileInput } from './inputs/FileInput.tsx';
import { multiMap, scalarMap } from './inputs/MapInputs.tsx';
import { nonInput } from './inputs/NonInput.tsx';
import {
  numberInput,
  numberMultiSelect,
  sliderInput,
} from './inputs/NumberInputs.tsx';
import { dataframeTable, seriesTable } from './inputs/TableInputs.tsx';
import {
  autocompleteInput,
  jsonInput,
  richTextInput,
  textArea,
  textInput,
} from './inputs/TextInputs.tsx';

export type {
  CommonInputProps,
  FieldInputProps,
  InputType,
} from './inputs/field-input-types.ts';

// Each input type's input, from the modules in inputs/, one for each kind of value
const INPUTS: Record<InputType, RenderInput> = {
  'text-input': textInput,
  'text-area': textArea,
  'json-input': jsonInput,
  markdown: richTextInput('markdown'),
  html: richTextInput('html'),
  'auto-complete': autocompleteInput,
  'int-input': numberInput('int'),
  'float-input': numberInput('float'),
  'int-slider': sliderInput,
  'float-slider': sliderInput,
  'float-multi-select': numberMultiSelect,
  select: selectInput,
  'grouped-select': groupedSelect,
  'multi-select': multiSelect,
  'segmented-control': segmentedControl,
  switch: switchInput,
  checkbox,
  'checkbox-group': checkboxGroup,
  'color-input': colorInput,
  'color-multi-select': colorMultiSelect,
  date: dateInput,
  'date-time': dateTimeInput,
  'file-input': fileInput,
  'scalar-map': scalarMap,
  'multi-map': multiMap,
  'series-table': seriesTable,
  'dataframe-table': dataframeTable,
  'non-input': nonInput,
};

/**
 * The input of `inputType` for a field. It's called as a function, not rendered as a component,
 * so that the input is the field's own element, and an input that stays the same kind of element
 * when the field's type changes, such as a number input, keeps its state.
 */
export function renderFieldInput(inputType: InputType, props: FieldInputProps): ReactNode {
  return INPUTS[inputType](props);
}
