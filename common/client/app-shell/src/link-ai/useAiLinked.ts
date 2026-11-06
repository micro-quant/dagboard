// Whether an AI is set up, as the assistant, the sidebar and the home's prompt read it.
import { useMemo } from 'react';
import { useBackend } from '@microquant/ui-core/core/backend/BackendProvider.tsx';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';
import { aiLinkedBy, editionLinked, type AiLinked } from './ai-linked.ts';
import { useAssistantKeyStatus } from './useAssistantKey.ts';
import { useLinkedCredits } from './useCredits.ts';

/**
 * Whether an AI is set up, which the assistant needs to answer, and the sidebar and the
 * home's prompt read: undefined until the status is read. `aiLinkedBy` says which source answers.
 */
export function useAiLinked(): AiLinked | undefined {
  const keeps = useBackend().assistantKey !== undefined;
  const { data: status } = useAssistantKeyStatus();
  const credits = useLinkedCredits();
  // The labels are in the chosen language
  const locale = useLocaleChoice();
  return useMemo(() => (keeps ? aiLinkedBy(status, credits) : editionLinked()), [keeps, status, credits, locale]);
}
