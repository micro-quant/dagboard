import { Button, Group, Pagination, Stack, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import type { ErrorOrNamedVariableWithValues } from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { FormField } from '../../../../core/common/CommonForm/components/FormField.tsx';
import {
  downloadValue,
  isCut,
  isTable,
  PAGE_ROWS,
  shownValue,
  tablePage,
} from '../inspect-values.ts';
import { useTablePage } from './useTablePage.ts';

/** A node's values, its outputs or its inputs, one after the other */
export function Values({
  values,
  baseName,
}: {
  values: ErrorOrNamedVariableWithValues;
  baseName: string;
}) {
  return (
    <Stack gap="md">
      {values.values.map((variable) => (
        <Value key={variable.name} variable={variable} baseName={baseName} />
      ))}
    </Stack>
  );
}

function typeOf(variable: NamedVariable): string {
  return variable.container === 'scalar'
    ? variable.type
    : `${variable.container} of ${variable.type}`;
}

/**
 * A value, with its type, a page of it if it's a big table, and its download. Its name is a
 * level-4 heading, under its section's.
 */
export function Value({
  variable,
  baseName,
}: {
  variable: NamedVariable;
  baseName: string;
}) {
  // ** local vars ** //
  const table = isTable(variable) ? variable.value : undefined;
  const { rows, pages, page, setPage } = useTablePage(table);
  const shown = table
    ? ({ ...variable, value: tablePage(table, page) } as NamedVariable)
    : shownValue(variable);
  // a brick's only output has no name
  const label = variable.label || variable.name || t('Value');

  return (
    <Stack gap={6} data-tour="inspect-value" data-name={variable.name}>
      <Group justify="space-between" wrap="nowrap" gap="xs">
        <Text component="h4" size="sm" fw={500} truncate="end">
          {label}{' '}
          <Text span size="xs" c="dimmed" ff="monospace">
            {typeOf(variable)}
          </Text>
        </Text>
        <Button
          size="compact-xs"
          variant="subtle"
          leftSection={<CustomIcon icon="tabler:download" size="xs" />}
          onClick={() => downloadValue(variable, baseName)}
          aria-label={t('Download {name}', { name: label })}
        >
          {t('Download')}
        </Button>
      </Group>
      <FormField
        key={page}
        field={shown}
        value={shown.value}
        onChange={() => {}}
        readOnly
        withTypeHints
        sectionsDefaultClosed={false}
        styleProps={{ mah: 300 }}
        // in the table's accordion, so that collapsing it hides the pager too
        tableProps={{
          insetHeader: true,
          footer: table && pages > 1 && (
            <TablePager
              page={page}
              pages={pages}
              rows={rows}
              label={label}
              onPage={setPage}
            />
          ),
        }}
      />
      {!table && isCut(variable) && (
        <Text size="xs" c="dimmed">
          {t('Cut short: download it for the whole value.')}
        </Text>
      )}
    </Stack>
  );
}

/**
 * A big table's pager: the rows its page shows, and the pages, counted from 0. Mantine's pager is
 * a plain element, which a name alone doesn't expose, so it's a navigation region named by the
 * table, and its arrows, which have only an icon, are named for what they do.
 */
function TablePager({
  page,
  pages,
  rows,
  label,
  onPage,
}: {
  page: number;
  pages: number;
  rows: number;
  label: string;
  onPage: (page: number) => void;
}) {
  return (
    <Group justify="space-between" wrap="nowrap" mt="xs">
      <Text size="xs" c="dimmed">
        {t('Rows {first}–{last} of {rows}', { first: page * PAGE_ROWS + 1, last: Math.min(rows, (page + 1) * PAGE_ROWS), rows })}
      </Text>
      <Pagination
        size="xs"
        total={pages}
        value={page + 1}
        onChange={(to) => onPage(to - 1)}
        role="navigation"
        aria-label={t('Pages of {name}', { name: label })}
        getControlProps={(control) => ({
          'aria-label':
            control === 'previous' ? t('Previous page') : t('Next page'),
        })}
      />
    </Group>
  );
}
