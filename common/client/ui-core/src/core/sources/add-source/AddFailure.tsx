// Why Add a source couldn't add the source, one line after another.
import { Alert, Stack, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

export function AddFailure({ lines }: { lines: readonly string[] }) {
  return (
    <Alert
      color="red"
      title={t("Couldn't add the source")}
      data-testid="source-failed"
    >
      <Stack gap={4}>
        {lines.map((line) => (
          <Text size="sm" key={line}>
            {line}
          </Text>
        ))}
      </Stack>
    </Alert>
  );
}
