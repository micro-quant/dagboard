// FormSections.tsx
import { Accordion, Box, Stack, Text } from '@mantine/core';
import type { FormVariable } from '@microquant/ui-kit/core/common/CommonForm/CommonForm.types.ts';
import type {
  Prettify,
  ValuesFromFields,
} from '@microquant/ui-kit/core/common/CommonForm/CommonForm.types.ts';
import {
  accordionName,
  accordionValue,
} from '@microquant/ui-kit/core/utils/accordion-value.ts';

import { FormGroups } from './FormGroups.tsx';

interface FormSectionsProps<F extends readonly FormVariable[]> {
  fieldsBySection: Record<string, FormVariable[]>;
  allFields: F;
  openedSections: string[];
  onSectionChange: (sections: string[]) => void;
  values: Prettify<ValuesFromFields<F>>;
  errorsMap: Record<string, string | null>;
  onFieldChange: (name: string, newValue: unknown) => void;
  onFieldBlur: (name: string) => void;
  withTypeHints?: boolean;
  sectionsDefaultClosed?: boolean;
}

const NO_SECTION_KEY = '__NO_SECTION__';

export function FormSections<F extends readonly FormVariable[]>({
  fieldsBySection,
  allFields,
  openedSections,
  onSectionChange,
  values,
  errorsMap,
  onFieldChange,
  onFieldBlur,
  withTypeHints,
  sectionsDefaultClosed,
}: FormSectionsProps<F>) {
  return (
    // A section's name can have spaces, which the accordion's ids can't
    <Accordion
      multiple
      value={openedSections.map(accordionValue)}
      onChange={(values) => onSectionChange(values.map(accordionName))}
    >
      <Stack>
        {Object.entries(fieldsBySection).map(([secKey, sectionFields]) => {
          if (secKey === NO_SECTION_KEY) {
            return (
              <Box w="100%" key={secKey}>
                <FormGroups
                  groupFields={sectionFields}
                  allFields={allFields}
                  values={values}
                  errorsMap={errorsMap}
                  onFieldChange={onFieldChange}
                  onFieldBlur={onFieldBlur}
                  withTypeHints={withTypeHints}
                  sectionsDefaultClosed={sectionsDefaultClosed}
                />
              </Box>
            );
          }
          return (
            <Accordion.Item key={secKey} value={accordionValue(secKey)}>
              <Accordion.Control>
                <Text size="sm" c="dimmed">
                  {secKey}
                </Text>
              </Accordion.Control>
              <Accordion.Panel>
                <FormGroups
                  groupFields={sectionFields}
                  allFields={allFields}
                  values={values}
                  errorsMap={errorsMap}
                  onFieldChange={onFieldChange}
                  onFieldBlur={onFieldBlur}
                  withTypeHints={withTypeHints}
                  sectionsDefaultClosed={sectionsDefaultClosed}
                />
              </Accordion.Panel>
            </Accordion.Item>
          );
        })}
      </Stack>
    </Accordion>
  );
}
