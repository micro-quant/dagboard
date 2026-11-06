// The AI's form, which the dialog and Settings → AI both show.
import type { ReactNode } from 'react';
import { Radio, Stack, VisuallyHidden } from '@mantine/core';
import type { AiSource } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import { CreditsSource } from './CreditsSource.tsx';
import { FormButtons } from './FormButtons.tsx';
import { KeyFields } from './KeyFields.tsx';
import { CreditsModelSelect, KeyModelSelect } from './ModelSelect.tsx';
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
 * key's fields under its own, one model whose list follows the source, the main button and, in the
 * dialog, the other one. A build without AI credits has the key alone, with no radio.
 */
export function AiSourceForm({ intro, action, dismiss, initialVendor, onLinked, onDismiss, onLeave }: AiSourceFormProps) {
  const form = useAiSourceForm({ initialVendor, onLinked, onLeave });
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
    />
  );

  return (
    <form onSubmit={(event) => void form.save(event)}>
      <Stack gap="md">
        {intro}
        {form.offersCredits ? (
          // The hidden label as a block, so its empty line doesn't push the sources down
          <Radio.Group
            value={shown.source}
            onChange={(value) => form.setSource(value as AiSource)}
            label={<VisuallyHidden>{t('Source')}</VisuallyHidden>}
            styles={{ label: { display: 'block' } }}
          >
            <Stack gap="sm">
              <CreditsSource credits={form.credits} checked={shown.onCredits} onAccount={form.toAccount} />
              <Source value="key" title={t('Own key')} line={t('Billed by the provider.')} checked={!shown.onCredits}>
                <Stack gap="sm" mt="sm" pl={{ base: 0, xs: 32 }}>
                  {keyFields}
                </Stack>
              </Source>
            </Stack>
          </Radio.Group>
        ) : (
          // The key is the one source, so it has no radio
          <Stack gap="sm">{keyFields}</Stack>
        )}
        {shown.onCredits ? (
          <CreditsModelSelect plan={shown.plan} model={shown.creditsModel} busy={busy} onPick={form.setCreditsModel} />
        ) : (
          <KeyModelSelect models={shown.keyModels} value={shown.keyModel} busy={busy} onPick={form.setKeyModel} />
        )}
        <Outcome outcome={form.outcome} />
        <FormButtons action={action} dismiss={dismiss} onDismiss={onDismiss} busy={busy} ready={shown.ready} />
      </Stack>
    </form>
  );
}
