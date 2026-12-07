// The AI form's state: what the user picks, what it shows, and its Save, Remove key and way to
// the account.
import { useState, type FormEvent } from 'react';
import type { AiSource } from '@microquant/api-core';
import type { AiVendor } from '@microquant/contracts/assistant';
import { t } from '@microquant/model/core/i18n/locale';
import { useAssistantCreditsStore } from '@microquant/ui-core/core/ai-assistant/credits/useAssistantCredits.ts';
import { useBackend } from '@microquant/ui-core/core/backend/BackendProvider.tsx';
import { useShellSlotsIfAny } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { openSettings } from '@microquant/ui-core/core/user-settings/openSettings.ts';
import { ACCOUNT_SECTION } from './settings-part.ts';
import { settingsToSave, shownForm } from './source-form.ts';
import { useAiLinked } from './useAiLinked.ts';
import { useAssistantKey, useAssistantKeyStatus } from './useAssistantKey.ts';
import { useAccountCredits } from './useCredits.ts';
import { useKeyChange } from './useKeyChange.ts';

export interface AiSourceFormOptions {
  /** The provider it shows first, rather than the one saved. */
  initialVendor?: AiVendor;
  onLinked?: () => void;
  /** Called before it opens Settings' account, such as to close the dialog it's in. */
  onLeave?: () => void;
}

/** The form's state and actions: undefined until the key's status is read. */
export function useAiSourceForm({ initialVendor, onLinked, onLeave }: AiSourceFormOptions) {
  const assistantKey = useAssistantKey();
  const { assistant } = useBackend();
  const { data: status } = useAssistantKeyStatus();
  const linked = useAiLinked();
  const { data: credits } = useAccountCredits();
  const offersCredits = assistant.accountCredits !== undefined;
  const { busy, outcome, change } = useKeyChange();
  const [source, setSource] = useState<AiSource>();
  const [vendor, setVendor] = useState<AiVendor | undefined>(initialVendor);
  const [keyModel, setKeyModel] = useState<string>();
  const [creditsModel, setCreditsModel] = useState<string>();
  const [key, setKey] = useState('');
  const [remember, setRemember] = useState<boolean>();
  const [spendLimit, setSpendLimit] = useState<number>();
  const { track, rateCard } = useShellSlotsIfAny();

  if (status === undefined) {
    return undefined;
  }
  const shown = shownForm({ status, linked, credits, offersCredits, picks: { source, vendor, keyModel, creditsModel, key, remember, spendLimit }, card: rateCard });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const typed = key.trim() !== '';
    const saved = await change(t('Saved.'), () => assistantKey.set(settingsToSave(shown, key, offersCredits)));
    if (saved) {
      setKey('');
      if (shown.onCredits && !typed) {
        // Own key shows the saved key's again, not the provider only looked at
        setVendor(undefined);
        setKeyModel(undefined);
        setRemember(undefined);
        setSpendLimit(undefined);
      }
      if (shown.onCredits && shown.creditsModel) {
        // The panel answers with it next
        useAssistantCreditsStore.getState().pick(shown.creditsModel.id);
      }
      track?.('AI linked', { provider: shown.onCredits ? 'credits' : shown.vendor });
      onLinked?.();
    }
  };

  const remove = () =>
    change(t('Key removed.'), async () => {
      await assistantKey.clear();
      return assistantKey.status();
    });

  const toAccount = () => {
    onLeave?.();
    openSettings(ACCOUNT_SECTION);
  };

  /** Another provider, whose models start at its first. */
  const pickVendor = (value: AiVendor | undefined) => {
    setVendor(value);
    setKeyModel(undefined);
  };

  return {
    busy, outcome, offersCredits, credits, shown, key,
    setSource, pickVendor, setKeyModel, setCreditsModel, setKey, setRemember, setSpendLimit,
    save, remove, toAccount,
  };
}
