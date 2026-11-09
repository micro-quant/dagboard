// The review of a conversion that a backend without drafts, such as studio's, has saved already in
// the user's private folder: Keep opens it, and Discard deletes it with its Logic Bricks.
import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import { displayText } from '@microquant/contracts/names';
import { formatList, t } from '@microquant/model/core/i18n/locale';

import { useBusyFocus } from '../hooks/useBusyFocus.ts';
import { ConversionReport } from './ConversionReport.tsx';
import type { SavedStep } from './convert-step.ts';

export function SavedReview({
  step,
  sheet,
  onDiscard,
  onKeep,
}: {
  step: SavedStep;
  /** Whether the code was a workbook or a CSV file. */
  sheet: boolean;
  onDiscard: () => void;
  onKeep: () => void;
}) {
  const { report, saved } = step;
  // Where discarding fails, the review stays to say why, and Discard takes back the focus
  const discardRef = useBusyFocus(step.discarding === true);
  const bricks = saved.functions.length;
  return (
    <Stack>
      <ConversionReport
        report={report}
        source={step.source}
        sheet={sheet}
        lacking="runtime"
      />
      <Text size="sm" data-testid="code-import-saved">
        {bricks > 0
          ? t(
              "It's saved in your private folder as {name}, with {count, plural, one {# Logic Brick} other {# Logic Bricks}}: {bricks}. Keep opens it, and Discard deletes it and its Logic Bricks.",
              {
                name: report.dagboard,
                count: bricks,
                bricks: formatList(
                  saved.functions.map((id) => displayText(id))
                ),
              }
            )
          : t(
              "It's saved in your private folder as {name}. Keep opens it, and Discard deletes it.",
              { name: report.dagboard }
            )}
      </Text>
      {step.failed && (
        <Alert color="red" title={t('Discarding failed')}>
          {step.failed}
        </Alert>
      )}
      <Group justify="flex-end">
        <Button
          ref={discardRef}
          variant="default"
          loading={step.discarding}
          onClick={onDiscard}
        >
          {t('Discard')}
        </Button>
        <Button disabled={step.discarding} onClick={onKeep} data-step-action>
          {t('Keep')}
        </Button>
      </Group>
    </Stack>
  );
}
