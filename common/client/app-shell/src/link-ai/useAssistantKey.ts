// The backend's AI key, and its status, which every part of the AI's setup reads.
import { useEffect } from 'react';
import type { AssistantKey } from '@microquant/api-core';
import { useBackend } from '@microquant/ui-core/core/backend/BackendProvider.tsx';
import { useQuery, useQueryClient } from '@tanstack/react-query';

/** The query of the key's status, which a change to the settings sets. */
export const STATUS_KEY = ['assistant-key'];

/** The backend's key, for a part that shows only where the backend keeps one. */
export function useAssistantKey(): AssistantKey {
  const { assistantKey } = useBackend();
  if (assistantKey === undefined) {
    throw new Error('The backend keeps no AI key');
  }
  return assistantKey;
}

/**
 * The key's status, without the key: whether one is set, the vendor, the model, Remember, the
 * source and the credits' model. A backend that keeps no key has no status.
 */
export function useAssistantKeyStatus() {
  const { assistantKey } = useBackend();
  const queryClient = useQueryClient();
  useEffect(() => {
    // Another tab changed the key or the settings
    const refetch = () => void queryClient.invalidateQueries({ queryKey: STATUS_KEY });
    window.addEventListener('storage', refetch);
    return () => window.removeEventListener('storage', refetch);
  }, [queryClient]);
  return useQuery({ queryKey: STATUS_KEY, queryFn: () => assistantKey!.status(), enabled: assistantKey !== undefined, staleTime: Infinity });
}
