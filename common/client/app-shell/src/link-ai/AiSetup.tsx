// The Set up AI dialog's heading and content, and the card the assistant's panel shows until an
// AI is set up.
import { Button, Group, Paper, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import type { AssistantSetupFormProps } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { AiSourceForm, type AiSourceFormProps } from './AiSourceForm.tsx';
import { openAiSettings } from './settings-part.ts';

const AI_ICON = 'tabler:cpu';

/** The dialog's content: what to pick, then the form with its two buttons. */
export function AiSetupDialogForm(props: AssistantSetupFormProps & Pick<AiSourceFormProps, 'initialVendor' | 'onLinked' | 'onLeave'>) {
  return (
    <AiSourceForm
      intro={
        <Text c="dimmed" lh={1.55}>
          {t('Choose where the AI comes from. Change it anytime in Settings → AI.')}
        </Text>
      }
      {...props}
    />
  );
}

/** The dialog's heading, beside the AI's icon on a tinted tile: Set up AI, unless `title` says otherwise. */
export function AiSetupTitle({ title = t('Set up AI') }: { title?: string }) {
  return (
    <Group gap={14} wrap="nowrap" component="span">
      <ThemeIcon size={48} radius={14} variant="light" aria-hidden>
        <CustomIconWrapper icon={AI_ICON} size="md" />
      </ThemeIcon>
      <Title order={2} component="span" fz={23} fw={700}>
        {title}
      </Title>
    </Group>
  );
}

/** What the assistant's panel shows until an AI is set up, under the question that waits for it. */
export function AiSetupCard() {
  return (
    <Paper radius={12} px={14} py={12} bg="var(--app-tint)" style={{ border: '1px solid var(--app-tint-border)' }}>
      <Stack gap="sm">
        <Group gap={8} wrap="nowrap">
          <ThemeIcon size={28} radius={8} variant="light" aria-hidden>
            <CustomIconWrapper icon={AI_ICON} size="sm" />
          </ThemeIcon>
          <Title order={3} fz={15} fw={650}>
            {t('Set up AI')}
          </Title>
        </Group>
        <Text size="sm" lh={1.5}>
          {t('The assistant needs AI credits or an own key to answer.')}
        </Text>
        <Button radius={10} onClick={openAiSettings}>
          {t('Set up AI')}
        </Button>
      </Stack>
    </Paper>
  );
}
