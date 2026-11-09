import { useAskAssistant } from '@microquant/ui-core/core/ai-assistant/hooks/useAskAssistant.ts';
import { useShellSlotsIfAny } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { useScope } from '@microquant/ui-core/core/tenant/TenantProvider.tsx';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import { useNavigate } from '@tanstack/react-router';
import { waiting } from './labels.ts';

/**
 * Go's build: the new dagboard, a draft until it's saved, then the assistant's panel open on the
 * question, which it asks once an AI is linked. The panel focuses its input as it asks. Make's
 * Dagboard builds the same way.
 */
export function useBuildDagboard(): (question: string) => Promise<void> {
  const askAssistant = useAskAssistant();
  const navigate = useNavigate();
  const scope = useScope();
  const { track } = useShellSlotsIfAny();
  return async (question) => {
    track?.('Prompt sent', {});
    await navigate({ to: scope.links.dashboard(undefined, scope.privateBucket, NEW_PAGE_ID) });
    askAssistant(question, waiting());
  };
}
