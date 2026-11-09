import { t } from '@microquant/model/core/i18n/locale';
import type { Ref } from 'react';
import { AppShell, Text } from '@mantine/core';
import type { AssistantCredits } from '@microquant/api-core';
import { tNodes } from '@microquant/ui-kit/core/i18n/useT.ts';

import { AIAssistantInput } from '../AIAssistantInput.tsx';
import { AssistantCreditsBar } from '../credits/AssistantCreditsBar.tsx';
import type { PlanModel } from '../credits/credits.ts';
import { CreditsRanOut } from '../credits/CreditsRanOut.tsx';
import type { AssistantPage } from '../store/useAssistantPageStore.ts';
import { aiDisclosure } from './disclosure.ts';

interface AskSectionProps {
  /** Whether the credits ran out, which shows what's left to do in place of the input. */
  outOfCredits: boolean;
  /** Whether the input shows, as the assistant is ready and no conversion is running. */
  takesQuestions: boolean;
  /** The dagboard or brick open beside the panel, which questions are about. */
  page: AssistantPage | undefined;
  /** The managed AI credits the questions are charged to, if any. */
  credits: AssistantCredits | null | undefined;
  models: PlanModel[];
  /** The model that answers next: the one picked, or the plan's first. */
  model: PlanModel | undefined;
  onPick: (model: string) => void;
  onQuestionSubmit: (question: string) => Promise<boolean>;
  /** Whether the next question waits for the answer being given. */
  waits: boolean;
  inputRef: Ref<HTMLInputElement>;
  /** Whether a question asks for a change to what's shown, rather than starting. */
  asksForChange: boolean;
}

/**
 * The foot of the assistant's panel: the page that questions are about, the credits and the model
 * that answers, the input, and what the assistant is.
 */
export const AskSection = ({
  outOfCredits,
  takesQuestions,
  page,
  credits,
  models,
  model,
  onPick,
  onQuestionSubmit,
  waits,
  inputRef,
  asksForChange,
}: AskSectionProps) => (
  <AppShell.Section
    px={14}
    py={12}
    style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}
  >
    {outOfCredits && <CreditsRanOut />}
    {takesQuestions && !outOfCredits && (
      <>
        {page && (
          <Text
            size="xs"
            c="dimmed"
            mb={8}
            truncate
            data-testid="assistant-page"
          >
            {page.kind === 'brick'
              ? tNodes('About this brick: {title}', {
                  title: <b>{page.title}</b>,
                })
              : tNodes('About this dagboard: {title}', {
                  title: <b>{page.title}</b>,
                })}
          </Text>
        )}
        {credits && (
          <AssistantCreditsBar
            credits={credits}
            models={models}
            model={model}
            onPick={onPick}
          />
        )}
        <AIAssistantInput
          onQuestionSubmit={onQuestionSubmit}
          waits={waits}
          inputRef={inputRef}
          placeholder={
            asksForChange ? t('Ask for a change') : t('Ask the assistant')
          }
        />
      </>
    )}
    {/* Without the input too, while a question waits for an AI */}
    <Text
      size="xs"
      c="dimmed"
      mt={takesQuestions || outOfCredits ? 8 : 0}
      data-testid="assistant-disclosure"
    >
      {aiDisclosure()}
    </Text>
  </AppShell.Section>
);
