import { Box, Group, Stack, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { useQuery } from '@tanstack/react-query';

import { useBackend } from '../../backend/BackendProvider.tsx';
import { originKey, sourceGroups } from '../../bundles/sources/sources.ts';
import useOverlayStore from '../../hooks/useOverlayStore.ts';
import { CardButton, SettingsGroup } from '../SettingsParts.tsx';
import { originTitle } from './origin-title.ts';

/**
 * The places the user imported dagboards from, for a backend with bundles and sources, each with
 * its dagboards and Update…, whose modal takes the dialog's place: a ruled group, shown once there
 * is one. A source added from a .zip by an earlier version of the app isn't updated: its row says
 * so. A workspace comes back from the repo or folder it's kept in, and a repo or folder comes in
 * through Sources, so Storage offers no import.
 */
export function ImportedFrom() {
  const { bundles, sources } = useBackend();
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const { data: groups } = useQuery({
    queryKey: ['dagboard-sources'],
    queryFn: async () => sourceGroups(await bundles!.listSources()),
    enabled: bundles !== undefined && sources !== undefined,
  });

  if (!sources || groups === undefined || groups.length === 0) return null;
  return (
    <SettingsGroup>
      <Stack gap="xs" data-testid="sources">
        <Text size="sm" fw={500}>
          {t('Imported from')}
        </Text>
        {groups.map(({ origin, dagboards }) => (
          <Group
            key={originKey(origin)}
            justify="space-between"
            wrap="nowrap"
            data-testid="source"
          >
            <Box miw={0}>
              <Text size="sm">{originTitle(origin)}</Text>
              <Text size="xs" c="dimmed" truncate>
                {dagboards.join(', ')}
              </Text>
              {origin.kind === 'file' && (
                <Text size="xs" c="dimmed" data-testid="source-zip">
                  {t("A .zip can't be updated.")}
                </Text>
              )}
            </Box>
            {origin.kind !== 'file' && (
              <CardButton
                style={{ flexShrink: 0 }}
                onClick={() =>
                  setActiveOverlay({
                    type: 'updateSource',
                    origin,
                    dagboards,
                  })
                }
              >
                {t('Update…')}
              </CardButton>
            )}
          </Group>
        ))}
      </Stack>
    </SettingsGroup>
  );
}
