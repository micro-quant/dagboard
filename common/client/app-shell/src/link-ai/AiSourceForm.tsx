// The AI's form, which the dialog and Settings → AI both show.
import type { ReactNode } from 'react';
import { Stack } from '@mantine/core';
import type { AiSource } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import { useBusyFocus } from '@microquant/ui-core/core/hooks/useBusyFocus.ts';
import CustomRadioGroup from '@microquant/ui-kit/core/custom/CustomRadioGroup.tsx';
import { CreditsSource } from './CreditsSource.tsx';
import { FormButtons } from './FormButtons.tsx';
import { KeyFields } from './KeyFields.tsx';
import { CreditsModelSelect, KeyModelSelect, SpendLimitInput } from './ModelSelect.tsx';
import { Outcome } from './Outcome.tsx';
import { Source } from './Source.tsx';
import { useAiSourceForm, type AiSourceFormOptions } from './useAiSourceForm.ts';

export interface AiSourceFormProps extends AiSourceFormOptions {
  /** What it says above the sources. */
  intro?: ReactNode;
  /** The main action. */
  action: string;
  /** The other button, which Settings doesn't have. */
  dismiss?: string;
  onDismiss?: () => void;
}

/**
 * The form, which the dialog and Settings both show: the sources, AI credits first, the
 * key's fields under its own, with the key's model beside its provider, the credits' model under
 * them, the main button and, in the dialog, the other one. A build without AI credits has the key alone, with no radio.
 */
export function AiSourceForm({ intro, action, dismiss, initialVendor, onLinked, onDismiss, onLeave }: AiSourceFormProps) {
  const form = useAiSourceForm({ initialVendor, onLinked, onLeave });
  // Where saving fails, the form stays to say why, and the button pressed, or the field Enter saved
  // from, takes back the focus
  const formRef = useBusyFocus<HTMLFormElement>(form?.busy === true);
  if (form === undefined) {
    return null;
  }
  const { busy, shown } = form;

  // The key's fields: under its own card beside the credits, else alone
  const keyFields = (
    <KeyFields
      vendor={shown.vendor}
      provider={shown.provider}
      keySet={shown.keySet}
      apiKey={form.key}
      remember={shown.remember}
      busy={busy}
      onVendor={form.pickVendor}
      onKey={form.setKey}
      onRemember={form.setRemember}
      onRemove={form.remove}
      // The key's model, on the provider's row, since its list follows the provider, while the key is the source
      beside={shown.onCredits ? undefined : <KeyModelSelect models={shown.keyModels} value={shown.keyModel} busy={busy} onPick={form.setKeyModel} />}
    />
  );

  return (
    <form ref={formRef} onSubmit={(event) => void form.save(event)}>
      <Stack gap="md">
        {intro}
        {form.offersCredits ? (
          <CustomRadioGroup
            value={shown.source}
            onChange={(value) => form.setSource(value as AiSource)}
            aria-label={t('Source')}
          >
            <Stack gap="sm">
              <CreditsSource credits={form.credits} checked={shown.onCredits} onAccount={form.toAccount} />
              <Source value="key" title={t('Own key')} line={t('Billed by the provider.')} checked={!shown.onCredits}>
                <Stack gap="sm" mt="sm" pl={{ base: 0, xs: 32 }}>
                  {keyFields}
                </Stack>
              </Source>
            </Stack>
          </CustomRadioGroup>
        ) : (
          // The key is the one source, so it has no radio
          <Stack gap="sm">{keyFields}</Stack>
        )}
        {shown.onCredits ? (
          <CreditsModelSelect plan={shown.plan} model={shown.creditsModel} busy={busy} onPick={form.setCreditsModel} />
        ) : (
          shown.spendLimit !== undefined && <SpendLimitInput value={shown.spendLimit} busy={busy} onChange={form.setSpendLimit} />
        )}
        <Outcome outcome={form.outcome} />
        <FormButtons action={action} dismiss={dismiss} onDismiss={onDismiss} busy={busy} ready={shown.ready} />
      </Stack>
    </form>
  );
}
