// The own key's fields: the provider, the key, Remember, where to get a key and how it's
// stored, and Remove key.
import type { ReactNode } from 'react';
import { Anchor, Button, Checkbox, Group, Select, SimpleGrid, Text, TextInput } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { AI_PROVIDERS, AI_VENDORS, type AiProvider, type AiVendor } from '@microquant/contracts/assistant';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

const PROVIDERS = AI_VENDORS.map((value) => ({ value, label: AI_PROVIDERS[value].label }));

interface KeyFieldsProps {
  vendor: AiVendor;
  provider: AiProvider;
  /** Whether a key is set for the provider shown. */
  keySet: boolean;
  /** The key typed. */
  apiKey: string;
  remember: boolean;
  busy: boolean;
  onVendor: (vendor: AiVendor | undefined) => void;
  onKey: (key: string) => void;
  onRemember: (remember: boolean) => void;
  onRemove: () => Promise<boolean>;
  /** What shows beside the provider, such as the model, on a row of their own where there's room. */
  beside?: ReactNode;
}

/** The key's fields, which show under the own key's card beside the credits, else alone. */
export function KeyFields({ vendor, provider, keySet, apiKey, remember, busy, onVendor, onKey, onRemember, onRemove, beside }: KeyFieldsProps) {
  // The rest of the note on the key, a click away
  const [keyKept, { toggle: toggleKeyKept }] = useDisclosure(false);
  return (
    <>
      <SimpleGrid cols={{ base: 1, xs: beside === undefined ? 1 : 2 }} spacing="sm" maw={beside === undefined ? 320 : undefined}>
        <Select
          label={t('Provider')}
          data={PROVIDERS}
          value={vendor}
          onChange={(value) => onVendor((value as AiVendor | null) ?? undefined)}
          allowDeselect={false}
          disabled={busy}
        />
        {beside}
      </SimpleGrid>
      <TextInput
        label={t('{provider} API key', { provider: provider.label })}
        description={
          <Anchor href={provider.console} target="_blank" rel="noopener noreferrer" size="xs" data-testid="ai-get-key">
            <Group gap={4} wrap="nowrap" component="span">
              <span>{t('Get a key from {provider}', { provider: provider.label })}</span>
              <CustomIconWrapper icon="tabler:external-link" size="xs" />
            </Group>
          </Anchor>
        }
        inputWrapperOrder={['label', 'description', 'input', 'error']}
        size="md"
        radius={12}
        type="password"
        autoComplete="off"
        spellCheck={false}
        // The key is never shown back: the field only takes a new one
        placeholder={keySet ? t('Key set. Paste a new one to replace it.') : `${provider.keyPrefix}…`}
        value={apiKey}
        onChange={(event) => onKey(event.currentTarget.value)}
        disabled={busy}
      />
      <Checkbox
        label={t('Remember on this device')}
        checked={remember}
        onChange={(event) => onRemember(event.currentTarget.checked)}
        disabled={busy}
      />
      <Text size="xs" c="dimmed" lh={1.5}>
        {t('The key stays in this browser. Your prompts and data go only to {provider}.', {
          provider: provider.label,
        })}{' '}
        <Anchor component="button" type="button" size="xs" aria-expanded={keyKept} onClick={toggleKeyKept}>
          {t('How the key is stored')}
        </Anchor>
      </Text>
      {keyKept && (
        <Text size="xs" c="dimmed" lh={1.5}>
          {t(
            "Any script on this page, browser extensions included, can read the key. With Remember on, it stays unencrypted in this browser until removed or the site's data is cleared; with it off, until the tab closes.",
          )}
        </Text>
      )}
      {/* The shown provider's key alone: another provider's is the saved one's, which it would remove */}
      {keySet && (
        <Group>
          <Button variant="subtle" color="red" size="compact-sm" onClick={() => void onRemove()} disabled={busy}>
            {t('Remove key')}
          </Button>
        </Group>
      )}
    </>
  );
}
