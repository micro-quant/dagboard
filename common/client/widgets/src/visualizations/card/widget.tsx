import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Group,
  Image,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { localeTimeZone, t } from '@microquant/model/core/i18n/locale';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';
import { isEqual } from 'lodash-es';

import { RecordFields } from '../../shared/custom/RecordFields.tsx';
import {
  fieldLabel,
  formatFieldValue,
  isFile,
  parseFields,
  recordErrors,
  recordFields,
  recordTable,
  rowCount,
  rowRecord,
  tableRow,
  type Field,
  type FieldValue,
  type FormRecord,
} from '../../shared/utils/record.ts';
import { useViewState } from '../../shared/view-state.ts';
import {
  dataUrlBytes,
  PauseAnimationButton,
  usePausableImage,
} from '../image/pausable-image.tsx';
import type { CardVizWidgetProps } from './config.ts';

/** A record saved from a row, which the card shows for that row until its table changes. */
interface Saved {
  row: number;
  record: FormRecord;
}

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
  const rows = rowCount(table);
  const [picked, setPicked] = useViewState('row', () => 0);
  const row = Math.max(0, Math.min(picked, rows - 1));
  const [saved, setSaved] = useViewState<Saved | null>('saved', () => null);
  const [opened, setOpened] = useViewState('editing', () => false);
  const editing = mode === 'editable' || (!!allowEdit && opened);

  // A new table forgets what was saved from the last, and starts at its first row. Picked Row is
  // the row the card shows, sent once it draws and whenever that row changes, but not
  // again for the row it already holds, so redrawing the same table starts no run.
  const lastTable = useRef(table);
  const lastPicked = useRef(outputs['Picked Row']);
  useEffect(() => {
    let showing = row;
    if (!isEqual(lastTable.current, table)) {
      lastTable.current = table;
      setSaved(null);
      setPicked(0);
      showing = 0;
    }
    const pickedRow = rows === 0 ? [] : tableRow(table, showing);
    if (isEqual(lastPicked.current, pickedRow)) return;
    lastPicked.current = pickedRow;
    onWidgetUpdate({ ...outputs, 'Picked Row': pickedRow });
  }, [table, rows, row, outputs, onWidgetUpdate, setSaved, setPicked]);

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

  return (
    <Stack h="100%" gap="sm" style={{ overflow: 'auto' }} data-row={row}>
      <Group justify="space-between" wrap="nowrap" gap="xs">
        <Title order={5} lineClamp={1}>
          {title ? formatFieldValue(title, record[title.name] ?? null) : ''}
        </Title>
        {/* Its arrows and pencil are buttons, which a PDF leaves out */}
        <Group gap={4} wrap="nowrap">
          {rows > 1 && (
            <>
              <ActionIcon
                className="report-screen-only"
                variant="subtle"
                size="sm"
                aria-label={t('Previous row')}
                disabled={row === 0}
                onClick={() => setPicked(row - 1)}
              >
                <CustomIcon icon="tabler:chevron-left" size="sm" />
              </ActionIcon>
              {/* In words, so that one row doesn't read as the whole table */}
              <Text size="xs" c="dimmed" data-testid="card-row">
                {t('Row {row} of {rows}', { row: row + 1, rows })}
              </Text>
              <ActionIcon
                className="report-screen-only"
                variant="subtle"
                size="sm"
                aria-label={t('Next row')}
                disabled={row === rows - 1}
                onClick={() => setPicked(row + 1)}
              >
                <CustomIcon icon="tabler:chevron-right" size="sm" />
              </ActionIcon>
            </>
          )}
          {mode !== 'editable' && allowEdit && !opened && (
            <ActionIcon
              className="report-screen-only"
              variant="subtle"
              size="sm"
              aria-label={t('Edit')}
              onClick={() => setOpened(true)}
            >
              <CustomIcon icon="tabler:pencil" size="sm" />
            </ActionIcon>
          )}
        </Group>
      </Group>
      {parsed.error && (
        <Alert color="red" variant="light" p="xs">
          {parsed.error}
        </Alert>
      )}
      {image !== null && (
        <Box pos="relative">
          <Image
            src={pausable.shown}
            alt={imageAlt}
            mah={160}
            fit="contain"
            style={pausable.hidden ? { opacity: 0 } : undefined}
          />
          {pausable.animated && <PauseAnimationButton image={pausable} />}
        </Box>
      )}
      {editing ? (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Stack gap="sm">
            <RecordFields
              fields={shown}
              record={draft}
              errors={showErrors ? errors : {}}
              onChange={(name: string, value: FieldValue) =>
                setDraft({ ...draft, [name]: value })
              }
              disabled={false}
              columns={columns === '2' ? 2 : 1}
              timeZone={timeZone}
            />
            <Group justify="flex-end" gap="xs">
              <Button
                variant="default"
                size="xs"
                onClick={() => {
                  setDraft(record);
                  setShowErrors(false);
                  setOpened(false);
                }}
                disabled={mode === 'editable' && isEqual(draft, record)}
              >
                {mode === 'editable' ? t('Reset') : t('Cancel')}
              </Button>
              <Button type="submit" size="xs">
                {t('Save')}
              </Button>
            </Group>
          </Stack>
        </form>
      ) : (
        <>
          <Values
            fields={body.filter(({ name }) => highlighted.has(name))}
            record={record}
            columns={columns === '2' ? 2 : 1}
            highlight
          />
          <Values
            fields={body.filter(({ name }) => !highlighted.has(name))}
            record={record}
            columns={columns === '2' ? 2 : 1}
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
