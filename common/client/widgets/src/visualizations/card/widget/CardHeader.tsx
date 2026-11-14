import { ActionIcon, Group, Text, Title } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

/**
 * The card's header: its title and, on screen, its buttons. A table of several rows has a row
 * picker, the previous and next rows' arrows with the row it shows between them; `onEdit`, where
 * given, is the pencil that opens the edit form.
 */
export function CardHeader({
  title,
  row,
  rows,
  onPick,
  onEdit,
}: {
  title: string;
  row: number;
  rows: number;
  onPick: (row: number) => void;
  onEdit: (() => void) | undefined;
}) {
  return (
    <Group justify="space-between" wrap="nowrap" gap="xs">
      <Title order={5} lineClamp={1}>
        {title}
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
              onClick={() => onPick(row - 1)}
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
              onClick={() => onPick(row + 1)}
            >
              <CustomIcon icon="tabler:chevron-right" size="sm" />
            </ActionIcon>
          </>
        )}
        {onEdit && (
          <ActionIcon
            className="report-screen-only"
            variant="subtle"
            size="sm"
            aria-label={t('Edit')}
            onClick={onEdit}
          >
            <CustomIcon icon="tabler:pencil" size="sm" />
          </ActionIcon>
        )}
      </Group>
    </Group>
  );
}
