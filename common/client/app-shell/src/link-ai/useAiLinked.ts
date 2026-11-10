// Whether an AI is set up, as the assistant, the sidebar and the home's prompt read it.
import { useMemo } from 'react';
import { useBackend } from '@microquant/ui-core/core/backend/BackendProvider.tsx';
import { useShellSlotsIfAny } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';
import { aiLinkedBy, editionLinked, type AiLinked } from './ai-linked.ts';
import { useAssistantKeyStatus } from './useAssistantKey.ts';
import { useLinkedCredits } from './useCredits.ts';

/**
 * Whether an AI is set up, which the assistant needs to answer, and the sidebar and the
 * home's prompt read: undefined until the status is read. `aiLinkedBy` says which source answers,
 * with the credits' models on the edition's rate card.
 */
export function useAiLinked(): AiLinked | undefined {
  const keeps = useBackend().assistantKey !== undefined;
  const { data: status } = useAssistantKeyStatus();
  const credits = useLinkedCredits();
  const { rateCard } = useShellSlotsIfAny();
  // The labels are in the chosen language
  const locale = useLocaleChoice();
  return useMemo(() => (keeps ? aiLinkedBy(status, credits, rateCard) : editionLinked()), [keeps, status, credits, rateCard, locale]);
}
