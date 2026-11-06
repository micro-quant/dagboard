import { t } from '@microquant/model/core/i18n/locale';
import { Alert, Button, Group, List, Loader, Stack, Text } from '@mantine/core';

import { apiText, plannedKey, type VersionMove } from './move-plan.ts';
import type { Step } from './useVersionMove.ts';

interface MoveStatusProps {
  /** A step with no dialog of its own: reading the version, failed, or nothing to move. */
  step: Exclude<Step, { step: 'review' | 'mapping' }>;
  move: VersionMove;
  onBack: () => void;
  onCancel: () => void;
  /** After a failure: read the version again. */
  onRetry: () => void;
}

/** Where the move is in Replace brick…: reading the version, why it failed, or that it has none of the bricks. */
export function MoveStatus({
  step,
  move,
  onBack,
  onCancel,
  onRetry,
}: MoveStatusProps) {
  return (
    <Stack data-testid="version-move">
      {step.step === 'reading' && (
        <Group gap="sm">
          <Loader size="sm" />
          <Text size="sm">
            {t('Reading {repo} at {version}…', { repo: move.repo, version: move.name })}
          </Text>
        </Group>
      )}
      {step.step === 'failed' && (
        <Alert color="red" title={t("Couldn't move to {version}", { version: move.name })}>
          {step.message}
        </Alert>
      )}
      {step.step === 'missing' && (
        <Alert color="yellow" title={t('Nothing to move to {version}', { version: move.name })}>
          <List size="sm">
            {step.planned.map((brick) => (
              <List.Item key={plannedKey(brick)}>
                {apiText(brick, move)}
              </List.Item>
            ))}
          </List>
        </Alert>
      )}
      <Group justify="space-between">
        <Button variant="default" onClick={onBack}>
          {t('Back')}
        </Button>
        <Group>
          <Button variant="default" onClick={onCancel}>
            {t('Cancel')}
          </Button>
          {step.step === 'failed' && (
            <Button onClick={onRetry}>{t('Try again')}</Button>
          )}
        </Group>
      </Group>
    </Stack>
  );
}
