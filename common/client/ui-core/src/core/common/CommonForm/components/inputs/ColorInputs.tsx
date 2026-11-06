import CustomColorInput from '@microquant/ui-kit/core/custom/CustomColorInput.tsx';
import { CustomColorMultiSelect } from '@microquant/ui-kit/core/custom/CustomColorMultiSelect.tsx';

import type { RenderInput } from './field-input-types.ts';

// The inputs of colors: one color, or several

export const colorInput: RenderInput = ({ field, value, defaultValue, common, onChange }) => (
  <CustomColorInput
    {...common}
    defaultValue={(value as string) ?? defaultValue}
    onChangeEnd={(clr: string) => onChange(clr)}
    placeholder={field.placeholder}
    swatchVariant={field.swatchVariant}
  />
);

export const colorMultiSelect: RenderInput = ({
  field,
  value,
  defaultValue,
  common,
  onChange,
}) => (
  <CustomColorMultiSelect
    {...common}
    value={(value as string[]) ?? defaultValue}
    onChange={(newArr) => onChange(newArr)}
    min={field.min}
    max={field.max}
  />
);
