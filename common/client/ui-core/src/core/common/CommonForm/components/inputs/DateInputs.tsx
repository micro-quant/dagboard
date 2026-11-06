import CustomDate from '@microquant/ui-kit/core/custom/CustomDate.tsx';
import CustomDateTime from '@microquant/ui-kit/core/custom/CustomDateTime.tsx';

import type { RenderInput } from './field-input-types.ts';

// The inputs of dates: a day, or a day and a time

export const dateInput: RenderInput = ({ field, value, defaultValue, common, onChange }) => (
  <CustomDate
    {...common}
    value={(value ?? defaultValue) as Date | null}
    onChange={(date) => {
      onChange(date);
    }}
    required={field.required}
  />
);

export const dateTimeInput: RenderInput = ({ field, value, defaultValue, common, onChange }) => (
  <CustomDateTime
    {...common}
    value={(value ?? defaultValue) as Date | null}
    onChange={(date) => {
      onChange(date);
    }}
    required={field.required}
  />
);
