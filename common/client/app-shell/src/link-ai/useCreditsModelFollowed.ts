// The credits' model, kept the same in the assistant's panel and in Settings.
import { useEffect } from 'react';
import type { AssistantKey } from '@microquant/api-core';
import { useAssistantCreditsStore } from '@microquant/ui-core/core/ai-assistant/credits/useAssistantCredits.ts';
import { useBackend } from '@microquant/ui-core/core/backend/BackendProvider.tsx';
import { useQueryClient } from '@tanstack/react-query';
import { STATUS_KEY, useAssistantKeyStatus } from './useAssistantKey.ts';

/** The panel's store's one subscription per backend, with how many places ask for it. */
const followers = new Map<AssistantKey, { count: number; stop: () => void }>();

/**
 * Keeps the assistant panel's model and the credits' model saved in Settings the same: the saved
 * one starts the panel's, and one picked in the panel is saved, once per backend however many
 * places ask. The plan's first, after the panel learns the plan dropped the model picked, clears it.
 */
export function useCreditsModelFollowed(): void {
  const { assistantKey } = useBackend();
  const queryClient = useQueryClient();
  const { data: status } = useAssistantKeyStatus();
  const saved = status?.creditsModel;
  useEffect(() => {
    const { model, pick } = useAssistantCreditsStore.getState();
    if (saved !== undefined && model === undefined) pick(saved);
  }, [saved]);
  useEffect(() => {
    if (assistantKey === undefined) return;
    let follower = followers.get(assistantKey);
    if (follower === undefined) {
      const stop = useAssistantCreditsStore.subscribe(({ model }, before) => {
        if (model === before.model) return;
        void assistantKey.set({ creditsModel: model ?? null }).then((next) => queryClient.setQueryData(STATUS_KEY, next));
      });
      follower = { count: 0, stop };
      followers.set(assistantKey, follower);
    }
    follower.count += 1;
    const following = follower;
    return () => {
      following.count -= 1;
      if (following.count === 0) {
        following.stop();
        followers.delete(assistantKey);
      }
    };
  }, [assistantKey, queryClient]);
}
