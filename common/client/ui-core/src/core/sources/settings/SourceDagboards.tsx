// A source's dagboards, and a default source's samples, as its row lists them, each to open in the
// source or to Use, a copy in the workspace.
import { Anchor, Box, Group, Stack, Text } from '@mantine/core';
import type { Source } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import useAppRouter from '../../hooks/useAppRouter.tsx';
import useOverlayStore from '../../hooks/useOverlayStore.ts';
import { listingOrg } from '../../tenant/scope.ts';
import { useScope } from '../../tenant/TenantProvider.tsx';
import useAllDashboardSearchMetadata from '../../../dashboards/hooks/useAllDashboardSearchMetadata.ts';
import { CardButton } from '../../user-settings/SettingsParts.tsx';
import { ListFailure, useRetryFocus } from './ListFailure.tsx';
import { useKeptFailure } from '../../hooks/useKeptFailure.ts';

/** One dagboard of the list: its id and its line, with Open and Use. */
function DagboardItem({
  id,
  line,
  onOpen,
  onUse,
}: {
  id: string;
  /** What it shows, in one line, where it says. */
  line?: string;
  onOpen: () => void;
  onUse: () => void;
}) {
  return (
    <Group
      justify="space-between"
      wrap="nowrap"
      data-testid="source-dagboard"
      data-dagboard={id}
    >
      <Box miw={0}>
        <Text size="sm" truncate>
          {id}
        </Text>
        {line && (
          <Text size="xs" c="dimmed" truncate>
            {line}
          </Text>
        )}
      </Box>
      <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
        <Anchor
          component="button"
          size="xs"
          onClick={onOpen}
          data-testid="source-dagboard-open"
        >
          {t('Open')}
        </Anchor>
        <CardButton onClick={onUse} data-testid="source-dagboard-use">
          {t('Use')}
        </CardButton>
      </Group>
    </Group>
  );
}

/**
 * A source's dagboards, by name: Open opens one in the source, where a git source's is read-only,
 * and Use copies it into the workspace.
 */
export function SourceDagboards({ source }: { source: Source }) {
  const scope = useScope();
  const { data, error, errorUpdatedAt, isFetching, refetch } =
    useAllDashboardSearchMetadata(listingOrg(scope));
  const failure = useKeptFailure({ error, errorUpdatedAt, isFetching });
  const { list, retried } = useRetryFocus<HTMLDivElement>(data !== undefined);
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const { push } = useAppRouter();
  const dagboards = data
    ?.filter(({ bucket }) => bucket === source.namespace)
    .sort((a, b) => a.dashboardId.localeCompare(b.dashboardId));

  if (failure.error) {
    return (
      <ListFailure
        text={t("Couldn't list its dagboards.")}
        failedAt={failure.failedAt}
        reading={isFetching}
        onRetry={() => {
          retried();
          void refetch();
        }}
        data-testid="source-dagboards-failed"
      />
    );
  }
  if (dagboards === undefined) {
    return (
      <Text size="xs" c="dimmed">
        {t('Reading its dagboards…')}
      </Text>
    );
  }
  return (
    <Stack
      ref={list}
      tabIndex={-1}
      gap={4}
      pl="md"
      data-testid="source-dagboards"
    >
      {dagboards.length === 0 && (
        <Text size="xs" c="dimmed">
          {t('It has no dagboards.')}
        </Text>
      )}
      {dagboards.map(({ org, dashboardId: id, description }) => (
        <DagboardItem
          key={id}
          id={id}
          line={description}
          onOpen={() => {
            setActiveOverlay(null);
            push(scope.links.storedDashboard(org, source.namespace, id));
          }}
          onUse={() =>
            setActiveOverlay({
              type: 'useSourceDagboard',
              namespace: source.namespace,
              id,
              back: 'sources',
            })
          }
        />
      ))}
    </Stack>
  );
}

/**
 * A default source's samples, as its index lists them: Open opens one in the source, read-only,
 * and Use copies it into the workspace, as a source's dagboards do.
 */
export function SourceSamples({ source }: { source: Source }) {
  const scope = useScope();
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const { push } = useAppRouter();
  return (
    <Stack gap={4} pl="md" data-testid="source-dagboards">
      {(source.samples ?? []).map(({ id, line }) => (
        <DagboardItem
          key={id}
          id={id}
          line={line}
          onOpen={() => {
            setActiveOverlay(null);
            push(scope.links.storedDashboard(scope.org, source.namespace, id));
          }}
          onUse={() =>
            setActiveOverlay({
              type: 'useSourceDagboard',
              namespace: source.namespace,
              id,
              back: 'sources',
            })
          }
        />
      ))}
    </Stack>
  );
}
