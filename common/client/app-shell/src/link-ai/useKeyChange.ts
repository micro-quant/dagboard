// A change to the AI's settings, and how it went, which the form says itself.
import { useState } from 'react';
import { statusOfRejection, type AssistantKeyStatus } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import { assistantCreditsKey } from '@microquant/ui-core/core/ai-assistant/credits/useAssistantCredits.ts';
import { useQueryClient } from '@tanstack/react-query';
import { STATUS_KEY } from './useAssistantKey.ts';

/** How the last change went: its message, or the error's. */
export interface KeyChangeOutcome {
  failed: boolean;
  text: string;
}

/** A change to the settings, and how it went. */
export function useKeyChange() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<KeyChangeOutcome>();

  const change = async (done: string, action: () => Promise<AssistantKeyStatus>) => {
    setBusy(true);
    setOutcome(undefined);
    try {
      queryClient.setQueryData(STATUS_KEY, await action());
      // The credits are charged only while the key isn't in use
      void queryClient.invalidateQueries({ queryKey: assistantCreditsKey('').slice(0, 1) });
      setOutcome({ failed: false, text: done });
      return true;
    } catch (error) {
      setOutcome({ failed: true, text: (await statusOfRejection(error))?.message ?? t('Something went wrong. Try again.') });
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, outcome, change };
}
