import { normalizeStringMap } from '@microquant/model/core/custom/ScalarMapInput/utils/normalize';
import type {
  MultiMap,
  ScalarMapValueTypes,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { MultiMapInput } from '@microquant/ui-kit/core/custom/MultiMapInput.tsx';
import { ScalarMapInput } from '@microquant/ui-kit/core/custom/ScalarMapInput/ScalarMapInput.tsx';

import type { RenderInput } from './field-input-types.ts';

// The inputs of maps: a key to one value, or a key to several

export const scalarMap: RenderInput = ({ field, value, defaultValue, common, onChange }) => (
  <ScalarMapInput
    {...common}
    value={normalizeStringMap((value as string[]) ?? defaultValue)}
    valueType={field.type as ScalarMapValueTypes}
    onChange={(newVal) => onChange(newVal)}
    disableKeys={field.disableKeys}
    disableValues={field.disableValues}
    allowAddEntry={field.allowAddEntry}
    allowRemoveEntry={field.allowRemoveEntry}
    valueSuggestions={[...(field.valueSuggestions || [])]}
    uniqueKeys
  />
);

export const multiMap: RenderInput = ({ field, value, defaultValue, common, onChange }) => (
  <MultiMapInput
    {...common}
    value={(value as MultiMap) ?? defaultValue}
    valueType={field.type as ScalarMapValueTypes}
    onChange={(newVal) => onChange(newVal)}
    disableKeys={field.disableKeys}
    disableValues={field.disableValues}
    allowAddEntry={field.allowAddEntry}
    allowRemoveEntry={field.allowRemoveEntry}
    valueSuggestions={[...(field.valueSuggestions || [])]}
  />
);
