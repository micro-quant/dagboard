import { t } from '@microquant/model/core/i18n/locale';
import type { Ref } from 'react';
import { AppShell, Badge, Text, Tooltip } from '@mantine/core';
import type { AssistantCredits } from '@microquant/api-core';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { BRICK_ICON } from '@microquant/ui-kit/core/utils/constants.ts';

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

// A dagboard's icon, as the sidebar and the home show it
const DAGBOARD_ICON = 'tabler:layout-dashboard';

/**
 * The page the assistant has in context, as a badge with its kind's icon and its name: the questions
 * are about it. A long name is cut, and the tooltip says it whole.
 */
function PageBadge({ page }: { page: AssistantPage }) {
  const about =
    page.kind === 'brick'
      ? t('About this brick: {title}', { title: page.title })
      : t('About this dagboard: {title}', { title: page.title });
  return (
    <Tooltip label={about} withArrow openDelay={300} multiline maw={280}>
      <Badge
        variant="light"
        radius="sm"
        size="lg"
        tt="none"
        fw={500}
        maw="100%"
        mb={8}
        aria-label={about}
        data-testid="assistant-page"
        data-kind={page.kind}
        leftSection={
          <CustomIconWrapper
            icon={page.kind === 'brick' ? BRICK_ICON : DAGBOARD_ICON}
            size="xs"
          />
        }
        styles={{ label: { overflow: 'hidden', textOverflow: 'ellipsis' } }}
      >
        {page.title}
      </Badge>
    </Tooltip>
  );
}

/**
 * The foot of the assistant's panel: the badge of the page that questions are about, the credits and the model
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
    {/* What the assistant has in context, whether or not it takes questions yet */}
    {page && <PageBadge page={page} />}
    {outOfCredits && <CreditsRanOut />}
    {takesQuestions && !outOfCredits && (
      <>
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
