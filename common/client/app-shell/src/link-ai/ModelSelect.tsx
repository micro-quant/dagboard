// The form's one model choice, whose list follows the source: the plan's models, with their
// credits per million tokens, or the key's provider's, and the key's spend limit per conversion.
import { Group, Select, Text } from '@mantine/core';
import { MAX_SPEND_LIMIT, MIN_SPEND_LIMIT } from '@microquant/contracts/assistant';
import CustomNumberInput from '@microquant/ui-kit/core/custom/CustomNumberInput.tsx';
import { t } from '@microquant/model/core/i18n/locale';
import { formatCredits, type PlanModel } from '@microquant/ui-core/core/ai-assistant/credits/credits.ts';

/** "390 in, 1,950 out": a model's credits per million tokens. */
const ratesText = ({ rates }: PlanModel) => t('{input} in, {output} out', { input: formatCredits(rates.input), output: formatCredits(rates.output) });

/** The credits' model, from the plan's, each with its rates. */
export function CreditsModelSelect({ plan, model, busy, onPick }: {
  plan: PlanModel[];
  model: PlanModel | undefined;
  busy: boolean;
  onPick: (id: string | undefined) => void;
}) {
  return (
    <Select
      label={t('Model')}
      description={model && t('{rates} credits per million tokens.', { rates: ratesText(model) })}
      inputWrapperOrder={['label', 'input', 'description']}
      data={plan.map(({ id, title }) => ({ value: id, label: title }))}
      renderOption={({ option }) => {
        const shown = plan.find(({ id }) => id === option.value)!;
        return (
          <Group justify="space-between" gap="md" wrap="nowrap" w="100%">
            <span>{shown.title}</span>
            <Text span size="xs" c="dimmed">{ratesText(shown)}</Text>
          </Group>
        );
      }}
      value={model?.id ?? null}
      onChange={(value) => onPick(value ?? undefined)}
      allowDeselect={false}
      disabled={busy || plan.length === 0}
      maw={320}
    />
  );
}

/** The key's model, from its provider's. */
export function KeyModelSelect({ models, value, busy, onPick }: {
  models: { value: string; label: string }[];
  value: string;
  busy: boolean;
  onPick: (id: string | undefined) => void;
}) {
  return (
    <Select
      label={t('Model')}
      data={models}
      value={value}
      onChange={(picked) => onPick(picked ?? undefined)}
      allowDeselect={false}
      disabled={busy}
      maw={320}
    />
  );
}

/**
 * The most a conversion of code or a workbook may spend with the key, in US dollars, which it
 * estimates from the model's list prices as it goes.
 */
export function SpendLimitInput({ value, busy, onChange }: {
  value: number;
  busy: boolean;
  onChange: (limit: number) => void;
}) {
  return (
    <CustomNumberInput
      label={t('Spend limit per conversion')}
      description={t('Converting code or a workbook stops once it has spent about this much with your key, as estimated from list prices.')}
      inputWrapperOrder={['label', 'input', 'description']}
      leftSection="$"
      allowDecimal
      precision={2}
      min={MIN_SPEND_LIMIT}
      max={MAX_SPEND_LIMIT}
      value={value}
      onChange={(next) => {
        if (typeof next === 'number' && next >= MIN_SPEND_LIMIT && next <= MAX_SPEND_LIMIT) {
          onChange(next);
        }
      }}
      disabled={busy}
      maw={320}
    />
  );
}
