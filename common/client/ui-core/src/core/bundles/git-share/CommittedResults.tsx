import { Checkbox, Stack, Table, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import { MoreText } from '../../common/MoreText.tsx';
import { useUserSettings } from '../../user-settings/hooks/useUserSettings.ts';
import { useUserSettingsMutations } from '../../user-settings/hooks/useUserSettingsSaver.ts';
import { useDagboardIds } from './useDagboardIds.ts';

/** Each dagboard's "Commit its latest results", the user setting a dagboard's settings keep too. */
export function CommittedResults() {
  const ids = useDagboardIds();
  const { data: committed = [] } = useUserSettings(
    (s) => s.committedResults ?? []
  );
  const { setResultsCommitted } = useUserSettingsMutations();

  return (
    <Stack gap={4}>
      <MoreText line={t('Latest results stay out of git unless you commit them.')}>
        {t(
          'They hold every value the widgets and Logic Bricks last showed, which can include the data the bricks read or fetched. Anyone who can read the repo sees them, in {file}.',
          { file: 'dagboards/<title>.results.json' }
        )}
      </MoreText>
      {ids.length === 0 ? (
        <Text size="sm">{t('No dagboards yet.')}</Text>
      ) : (
        <Table data-testid="commit-results">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('Dagboard')}</Table.Th>
              <Table.Th>{t('Commit its latest results')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {ids.map((id) => (
              <Table.Tr key={id}>
                <Table.Td>{id}</Table.Td>
                <Table.Td>
                  <Checkbox
                    aria-label={t('Commit the latest results of {name}', { name: id })}
                    checked={committed.includes(id)}
                    onChange={(event) =>
                      setResultsCommitted(id, event.currentTarget.checked)
                    }
                  />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}
