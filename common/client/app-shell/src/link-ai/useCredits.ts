// The two reads of a subscriber's AI credits: the ones the assistant's questions are charged to,
// and the signed-in account's, which the form shows whichever source is in use.
import type { AssistantCredits } from '@microquant/api-core';
import { assistantCreditsKey, useAssistantCredits } from '@microquant/ui-core/core/ai-assistant/credits/useAssistantCredits.ts';
import { useBackend } from '@microquant/ui-core/core/backend/BackendProvider.tsx';
import { useScopeIfAny } from '@microquant/ui-core/core/tenant/TenantProvider.tsx';
import { useQuery } from '@tanstack/react-query';

/**
 * The AI credits the assistant's questions are charged to, as its panel reads them:
 * null for none, as with the user's own key in use, no one signed in, or a backend without credits,
 * and undefined until they're read.
 */
export function useLinkedCredits(): AssistantCredits | null | undefined {
  const { assistant } = useBackend();
  const scope = useScopeIfAny();
  const credits = useAssistantCredits(scope?.assistant ?? scope?.org ?? '');
  if (assistant.credits === undefined || credits.isError) {
    return null;
  }
  return credits.data;
}

/**
 * The signed-in subscriber's credits, whichever source is in use: null with no one signed in, and
 * undefined until they're read, or where the backend offers no credits. Signing in or out reads
 * them again, as it does the assistant's.
 */
export function useAccountCredits() {
  const { assistant } = useBackend();
  return useQuery<AssistantCredits | null>({
    queryKey: [...assistantCreditsKey('').slice(0, 1), 'account'],
    queryFn: async () => (await assistant.accountCredits?.()) ?? null,
    enabled: assistant.accountCredits !== undefined,
    retry: false,
    staleTime: 0,
  });
}
