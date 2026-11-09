import { t } from '@microquant/model/core/i18n/locale';
import { Group } from '@mantine/core';
import { SearchableSelect } from '@microquant/ui-kit/core/custom/SearchableSelect.tsx';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

/** The types that a category's bricks take and give. */
export interface BrickTypes {
  inputs: string[];
  outputs: string[];
}

/**
 * The bricks list's filters by the type a brick takes and the type it gives, such as
 * `float series`, as the graph names them, which the search's text narrows further.
 */
export const BrickTypeFilter = ({
  types,
  inputType,
  outputType,
  onInputType,
  onOutputType,
}: {
  types: BrickTypes;
  inputType: string | null;
  outputType: string | null;
  onInputType: (type: string | null) => void;
  onOutputType: (type: string | null) => void;
}) => {
  const select = (
    label: string,
    icon: string,
    data: string[],
    value: string | null,
    onChange: (type: string | null) => void
  ) => (
    <SearchableSelect
      flex={1}
      size="xs"
      leftSection={<CustomIcon icon={icon} />}
      aria-label={label}
      placeholder={label}
      data={data}
      value={value}
      onChange={onChange}
      clearable
      clearButtonProps={{ 'aria-label': t('Clear selection') }}
      comboboxProps={{ zIndex: 10000 }}
      data-testid="brick-type-filter"
    />
  );
  return (
    <Group px="md" py="xs" gap="xs" wrap="nowrap">
      {select(
        t('Inputs'),
        'tabler:login-2',
        withValue(types.inputs, inputType),
        inputType,
        onInputType
      )}
      {select(
        t('Outputs'),
        'tabler:logout',
        withValue(types.outputs, outputType),
        outputType,
        onOutputType
      )}
    </Group>
  );
};

// The types, with the one chosen among them: one no brick has any more, such as after a brick is
// deleted, still shows, so it can be cleared
const withValue = (types: string[], value: string | null) =>
  value === null || types.includes(value) ? types : [...types, value];
