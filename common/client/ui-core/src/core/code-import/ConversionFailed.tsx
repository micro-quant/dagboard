// The code import's steps when a conversion gave no dagboard: the model's answer, the backend's
// error, and the edition's setup after the AI vendor refused the user's key.
import type { ComponentType } from 'react';
import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import type { AssistantSetupFormProps } from '../layouts/main-layout/ShellSlots.tsx';

/** The model's answer when it made no dagboard. */
export function NoDagboard({
  answer,
  onClose,
  onTryAgain,
}: {
  answer: string;
  onClose: () => void;
  onTryAgain: () => void;
}) {
  return (
    <Stack>
      <Alert color="yellow" title={t('The assistant made no dagboard')}>
        <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
          {answer}
        </Text>
      </Alert>
      <Group justify="flex-end">
        <Button variant="default" onClick={onClose}>
          {t('Close')}
        </Button>
        <Button onClick={onTryAgain} data-step-action>
          {t('Try again')}
        </Button>
      </Group>
    </Stack>
  );
}

/** Why the conversion failed, with Set another key when the vendor refused the key. */
export function ConversionFailed({
  message,
  onClose,
  onTryAgain,
  onSetKey,
}: {
  message: string;
  onClose: () => void;
  onTryAgain: () => void;
  /** For a refused key that the edition's setup can set again. */
  onSetKey?: () => void;
}) {
  return (
    <Stack>
      <Alert color="red" title={t('The conversion failed')}>
        {message}
      </Alert>
      <Group justify="flex-end">
        <Button variant="default" onClick={onClose}>
          {t('Close')}
        </Button>
        <Button
          variant={onSetKey ? 'default' : undefined}
          onClick={onTryAgain}
          data-step-action
        >
          {t('Try again')}
        </Button>
        {onSetKey && (
          <Button onClick={onSetKey}>{t('Set another key')}</Button>
        )}
      </Group>
    </Stack>
  );
}

/** The edition's setup form, to set another key, under the vendor's refusal. */
export function KeyRefused({
  message,
  Form,
  onBack,
  onLinked,
}: {
  message: string;
  Form: ComponentType<AssistantSetupFormProps>;
  onBack: () => void;
  onLinked: () => void;
}) {
  return (
    <Stack>
      <Alert color="red" title={t('The AI vendor refused the key')}>
        {message}
      </Alert>
      <Form
        action={t('Save')}
        dismiss={t('Back')}
        onDismiss={onBack}
        onLinked={onLinked}
      />
    </Stack>
  );
}
