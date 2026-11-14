import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, SimpleGrid, Stack, Text } from '@mantine/core';
import { localeTimeZone, t } from '@microquant/model/core/i18n/locale';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';
import { isEqual } from 'lodash-es';

import {
  fieldLabel,
  formatFieldValue,
  isFile,
  parseFields,
  recordErrors,
  recordFields,
  recordTable,
  rowRecord,
  type Field,
  type FieldValue,
  type FormRecord,
} from '../../shared/utils/record.ts';
import { useViewState } from '../../shared/view-state.ts';
import { dataUrlBytes, usePausableImage } from '../image/pausable-image.tsx';
import type { CardVizWidgetProps } from './config.ts';
import { CardForm } from './widget/CardForm.tsx';
import { CardHeader } from './widget/CardHeader.tsx';
import { CardImage } from './widget/CardImage.tsx';
import { useShownRow } from './widget/useShownRow.ts';

/**
 * The image a field shows: a bytes column's file, as a data: URL of its media type and data, as
 * the Image widget shows one, or the field's text, a data: URL or an address. A file with no data,
 * or no text, has none.
 */
function imageSource(value: FieldValue | undefined): string | null {
  if (isFile(value)) {
    return value.value !== ''
      ? `data:${value.typeRef};base64,${value.value}`
      : null;
  }
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * A card that shows one record: each field's label and value, formatted by its type, with
 * a title, an image and highlighted fields. A table of several rows shows its first, with a row
 * picker that sends the row it shows as Picked Row. An editable card, or a read-only one that
 * allows editing, shows the record in the Form's fields, whose Save sends it as Record.
 *
 * Its parts are in `widget/` beside it: the row it shows (`useShownRow.ts`), its header with the
 * row picker and the pencil (`CardHeader.tsx`), its picture (`CardImage.tsx`) and its edit form
 * (`CardForm.tsx`).
 */
export default function CardWidget({
  inputs: { '': table },
  outputs,
  settings: {
    Fields: fieldsText,
    'Title Field': titleField,
    'Image Field': imageField,
    'Highlight Fields': highlightFields,
    'Hide Fields': hideFields,
    Mode: mode,
    'Allow Edit': allowEdit,
    Columns: columns,
  },
  onWidgetUpdate,
}: CardVizWidgetProps) {
  // Its datetimes show as tables show them: in the chosen time zone, or in UTC where it's
  // "Automatic". Its edit form shows and reads them in the same zone, so the two agree, and it
  // draws again when the choice changes.
  useLocaleChoice();
  const timeZone = localeTimeZone() ?? 'UTC';
  const parsed = useMemo(() => parseFields(fieldsText), [fieldsText]);
  const fields = useMemo(
    () => recordFields(parsed.fields, table),
    [parsed.fields, table]
  );
  const { rows, row, setPicked, saved, setSaved } = useShownRow(
    table,
    outputs,
    onWidgetUpdate
  );
  const [opened, setOpened] = useViewState('editing', () => false);
  const editing = mode === 'editable' || (!!allowEdit && opened);

  const record = useMemo(
    () =>
      saved !== null && saved.row === row
        ? saved.record
        : rowRecord(fields, table, row),
    [saved, row, fields, table]
  );
  const [draft, setDraft] = useState(record);
  const [showErrors, setShowErrors] = useState(false);
  useEffect(() => {
    setDraft(record);
    setShowErrors(false);
  }, [record]);

  const errors = recordErrors(fields, draft);
  const save = () => {
    if (Object.keys(errors).length > 0) {
      setShowErrors(true);
      return;
    }
    setSaved({ row, record: draft });
    setOpened(false);
    onWidgetUpdate({ ...outputs, Record: recordTable(fields, draft) });
  };
  const cancel = () => {
    setDraft(record);
    setShowErrors(false);
    setOpened(false);
  };

  const image = imageField ? imageSource(record[imageField]) : null;
  // An animated image can be paused, as in the Image widget, where its bytes are known: a file's,
  // or a data: URL's, but not an image at a web address, which isn't fetched to tell
  const pausable = usePausableImage(image ?? undefined, dataUrlBytes(image));

  if (rows === 0) {
    return (
      <Stack h="100%" align="center" justify="center">
        <Text c="dimmed" size="sm">
          {t('No record')}
        </Text>
      </Stack>
    );
  }

  const hidden = new Set<string>(hideFields);
  const highlighted = new Set<string>(highlightFields);
  const shown = fields.filter(({ name }) => !hidden.has(name));
  const title = fields.find(({ name }) => name === titleField);
  // The picture is the record's own data, so a screen reader hears it by its field's label, as
  // each other field is labelled; a label set to "" leaves it unnamed, as it shows no label
  const imageAlt = fieldLabel(
    fields.find(({ name }) => name === imageField) ?? { name: imageField ?? '' }
  );
  const body = shown.filter(
    ({ name }) => name !== titleField && name !== imageField
  );
  const columnCount = columns === '2' ? 2 : 1;

  return (
    <Stack h="100%" gap="sm" style={{ overflow: 'auto' }} data-row={row}>
      <CardHeader
        title={title ? formatFieldValue(title, record[title.name] ?? null) : ''}
        row={row}
        rows={rows}
        onPick={setPicked}
        onEdit={
          mode !== 'editable' && allowEdit && !opened
            ? () => setOpened(true)
            : undefined
        }
      />
      {parsed.error && (
        <Alert color="red" variant="light" p="xs">
          {parsed.error}
        </Alert>
      )}
      {image !== null && <CardImage image={pausable} alt={imageAlt} />}
      {editing ? (
        <CardForm
          fields={shown}
          draft={draft}
          errors={showErrors ? errors : {}}
          onChange={(name: string, value: FieldValue) =>
            setDraft({ ...draft, [name]: value })
          }
          onSave={save}
          onCancel={cancel}
          resets={mode === 'editable'}
          unchanged={isEqual(draft, record)}
          columns={columnCount}
          timeZone={timeZone}
        />
      ) : (
        <>
          <Values
            fields={body.filter(({ name }) => highlighted.has(name))}
            record={record}
            columns={columnCount}
            highlight
          />
          <Values
            fields={body.filter(({ name }) => !highlighted.has(name))}
            record={record}
            columns={columnCount}
          />
        </>
      )}
    </Stack>
  );
}

/** Fields' labels and values, in a grid. */
function Values({
  fields,
  record,
  columns,
  highlight = false,
}: {
  fields: Field[];
  record: FormRecord;
  columns: number;
  highlight?: boolean;
}) {
  if (fields.length === 0) return null;
  return (
    <SimpleGrid cols={columns} spacing="sm" verticalSpacing="xs">
      {fields.map((field) => (
        <Box key={field.name} data-field={field.name}>
          <Text size="xs" c="dimmed">
            {fieldLabel(field)}
          </Text>
          <Text
            size={highlight ? 'xl' : 'sm'}
            fw={highlight ? 700 : undefined}
            style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}
          >
            {formatFieldValue(field, record[field.name] ?? null)}
          </Text>
        </Box>
      ))}
    </SimpleGrid>
  );
}
