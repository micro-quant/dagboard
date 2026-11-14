import { Button, Group, Stack } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import { RecordFields } from '../../../shared/custom/RecordFields.tsx';
import type {
  Field,
  FieldValue,
  FormRecord,
} from '../../../shared/utils/record.ts';

/**
 * The card's edit form: the record's fields in the Form's controls, with Save, which submits it,
 * and a button that goes back to the record shown. An editable card's is Reset, which stays
 * disabled while nothing changed; a card opened for editing has Cancel, which closes the form too.
 */
export function CardForm({
  fields,
  draft,
  errors,
  onChange,
  onSave,
  onCancel,
  resets,
  unchanged,
  columns,
  timeZone,
}: {
  fields: readonly Field[];
  draft: FormRecord;
  /** The errors to show, by field name. */
  errors: Record<string, string>;
  onChange: (name: string, value: FieldValue) => void;
  onSave: () => void;
  onCancel: () => void;
  /** Whether the card is always editable, so its second button is Reset rather than Cancel. */
  resets: boolean;
  /** Whether the draft is the record shown. */
  unchanged: boolean;
  columns: number;
  timeZone: string;
}) {
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <Stack gap="sm">
        <RecordFields
          fields={fields}
          record={draft}
          errors={errors}
          onChange={onChange}
          disabled={false}
          columns={columns}
          timeZone={timeZone}
        />
        <Group justify="flex-end" gap="xs">
          <Button
            variant="default"
            size="xs"
            onClick={onCancel}
            disabled={resets && unchanged}
          >
            {resets ? t('Reset') : t('Cancel')}
          </Button>
          <Button type="submit" size="xs">
            {t('Save')}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
