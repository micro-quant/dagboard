import type { Any } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { CustomFileInput } from '@microquant/ui-kit/core/custom/CustomFileInput.tsx';

import type { RenderInput } from './field-input-types.ts';

// The input of a file

export const fileInput: RenderInput = ({ field, value, defaultValue, common, onChange }) => (
  <CustomFileInput
    {...common}
    accept={field.accept}
    value={(value as Any) ?? defaultValue}
    onChange={(file) => onChange(file)}
    // the label as text, without the type hints the field's label shows
    downloadName={field.label ?? field.name}
    placeholder={field.placeholder}
    rightSectionWidth={field.rightSectionWidth}
    withAsterisk={field.required}
  />
);
