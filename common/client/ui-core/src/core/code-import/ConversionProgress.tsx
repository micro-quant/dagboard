// The code import's steps while it works: the conversion, with each operation as it ends, and the
// opening of a review that the assistant's panel converted.
import { Button, Group, Loader, ScrollArea, Stack, Text } from '@mantine/core';
import type { CodeImportOperation } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { codeNoun, describe } from './conversion.ts';

/** The conversion of `name`, its operations so far, and Cancel. */
export function ConversionProgress({
  name,
  operations,
  onCancel,
}: {
  name: string;
  operations: CodeImportOperation[];
  onCancel: () => void;
}) {
  return (
    <Stack>
      <Group gap="sm">
        <Loader size="sm" />
        <Text size="sm">{t('Converting {name}…', { name })}</Text>
      </Group>
      <Operations operations={operations} what={codeNoun(name)} />
      <Group justify="flex-end">
        <Button variant="default" onClick={onCancel} data-step-action>
          {t('Cancel')}
        </Button>
      </Group>
    </Stack>
  );
}

/** A conversion the assistant's panel ran, while its review opens. */
export function OpeningReview() {
  return (
    <Group gap="sm">
      <Loader size="sm" />
      <Text size="sm">{t('Opening the review…')}</Text>
    </Group>
  );
}

/** The operations so far, the latest last. */
function Operations({
  operations,
  what,
}: {
  operations: CodeImportOperation[];
  /** What the assistant reads first: the workbook, the CSV file or the code, as codeNoun says it. */
  what: string;
}) {
  if (operations.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        {t(
          'The assistant is reading the {what, select, workbook {workbook} table {CSV file} other {code}}.',
          { what }
        )}
      </Text>
    );
  }
  return (
    <ScrollArea.Autosize mah={260}>
      <Stack gap={4}>
        {operations.map((operation, i) => (
          <Stack key={i} gap={0} data-testid="code-import-operation">
            <Text size="sm">
              <Text span c="dimmed">
                {operation.agent}
              </Text>{' '}
              {describe(operation)}
            </Text>
            {operation.error !== undefined && (
              <Text size="xs" c="red">
                {t('Failed: {error}', { error: operation.error })}
              </Text>
            )}
          </Stack>
        ))}
      </Stack>
    </ScrollArea.Autosize>
  );
}
