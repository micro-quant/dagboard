// The assistant's AI: where it comes from, a subscriber's AI credits or the user's own key, and
// one model choice, whose list follows the source and which is kept per source.
//
// The own key is a provider, a model from the contracts' list, and the key, which backend-worker's
// AssistantKey keeps in the window and the form never shows back.
//
// The credits need sign-in and a plan: their model is one of the plan's on the rate card, which
// the managed AI's calls name.
//
// The chosen source is used, and the other stays saved; without a choice, the key once it's set,
// else the credits.
//
// Settings → AI shows the form in its "Use AI in dagboard.ai" part, which saves in place; the
// conversion's modal, Make and the prompt's Go show it as a dialog, which then goes on. The dialog
// shows the edition's setup form where the edition has one, such as one that offers the same ways
// to use AI as its Settings → AI, and this form otherwise. The assistant's panel shows a card that
// opens Settings there until an AI is set up.
//
// The form says how a change went itself, since ui-kit's notifications load their icons from
// Iconify.
//
// Its parts are in link-ai/ beside it: whether an AI is set up (ai-linked.ts and useAiLinked.ts),
// the key's status and the credits it reads, the form's state (useAiSourceForm.ts and
// source-form.ts), and the form's, the dialog's and the panel's views.
import { Box, Group, Text } from '@mantine/core';
import { modals } from '@mantine/modals';
import type { AiVendor } from '@microquant/contracts/assistant';
import { t } from '@microquant/model/core/i18n/locale';
import { useShellSlotsIfAny, type AssistantSetup, type AssistantSetupFormProps } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { AiSetupCard, AiSetupDialogForm, AiSetupTitle } from './link-ai/AiSetup.tsx';
import { AiSourceForm } from './link-ai/AiSourceForm.tsx';
import { AI_SOURCE_PART, openAiSettings } from './link-ai/settings-part.ts';
import { useAiLinked } from './link-ai/useAiLinked.ts';
import { useCreditsModelFollowed } from './link-ai/useCreditsModelFollowed.ts';

export type { AiLinked } from './link-ai/ai-linked.ts';
export { AI_SOURCE_PART, openAiSettings, useAiLinked };

/** Whether the assistant can take questions: an AI is set up. */
function useAssistantReady(): boolean {
  useCreditsModelFollowed();
  return useAiLinked()?.linked ?? false;
}

interface LinkAiOptions {
  /** The heading: Set up AI, or Set up AI to start building when Go opens the dialog. */
  title?: string;
  /** The main action: Save, or Start building when Go opens the dialog. */
  action?: string;
  /** The other button: Not now, or Explore samples first. */
  dismiss?: string;
  /** The provider it shows first, such as the one picked on the dagboard.ai site. Default: the one saved. */
  vendor?: AiVendor;
  /** Called once an AI is set up, as the dialog closes. */
  onLinked?: () => void;
  /** Called when the user takes the other button. */
  onDismiss?: () => void;
}

/** The dialog's form: the edition's setup form, where it has one, else the AI's own. */
function LinkAiDialogForm(props: AssistantSetupFormProps) {
  const Form = useShellSlotsIfAny().assistantSetup?.dialog.Form ?? AiSetupDialogForm;
  return <Form {...props} />;
}

/** Opens the dialog that sets up the AI. */
export function openLinkAiDialog({ title = t('Set up AI'), action = t('Save'), dismiss = t('Not now'), vendor, onLinked, onDismiss }: LinkAiOptions = {}) {
  const modalId = modals.open({
    title: <AiSetupTitle title={title} />,
    size: 580,
    padding: 28,
    children: (
      <LinkAiDialogForm
        action={action}
        dismiss={dismiss}
        initialVendor={vendor}
        onLinked={() => {
          modals.close(modalId);
          onLinked?.();
        }}
        onDismiss={() => {
          modals.close(modalId);
          onDismiss?.();
        }}
        onLeave={() => modals.close(modalId)}
      />
    ),
  });
}

export const ASSISTANT_SETUP: AssistantSetup = {
  useReady: useAssistantReady,
  Setup: AiSetupCard,
  dialog: { title: <AiSetupTitle />, Form: AiSetupDialogForm },
  open: openAiSettings,
};

/** What's in use, as Settings' list and its part say it, such as "Claude Opus 5.5 · Own key". */
export function useAiStatus(): string | undefined {
  const linked = useAiLinked();
  if (linked === undefined) return undefined;
  return linked.linked ? linked.label : t('Not set up');
}

/** Settings → AI's "Use AI in dagboard.ai" part: what's in use, beside a dot that's green once an AI is set up, then the form, whose Save saves in place. */
export function AiSourceSettings() {
  const status = useAiStatus();
  const linked = useAiLinked()?.linked === true;
  if (status === undefined) {
    return null;
  }
  return (
    <AiSourceForm
      intro={
        <Group gap={8} wrap="nowrap">
          <Box
            w={8}
            h={8}
            style={{ flex: 'none', borderRadius: '50%', background: linked ? 'var(--mantine-color-green-6)' : 'var(--mantine-color-gray-5)' }}
            aria-hidden
          />
          <Text size="sm" data-testid="ai-in-use">
            {t('In use: {status}', { status })}
          </Text>
        </Group>
      }
      action={t('Save')}
    />
  );
}
