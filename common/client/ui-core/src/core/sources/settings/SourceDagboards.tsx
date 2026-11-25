// A source's dagboards, and a default source's samples, as its row lists them, each to open in the
// source with a click on its line, or to Use, a copy in the workspace.
import { useId } from 'react';
import { Group, Stack, Text, UnstyledButton } from '@mantine/core';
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

// A dagboard's line is its Open, as a list's item is, and its Use, the one other thing it does,
// shows on the line's hover and while the focus is in it, and all the time on a touch screen,
// so that a long list, such as the samples', reads as a list of names rather than a column of buttons
const DAGBOARD_ITEM_SX = {
  borderRadius: 'var(--mantine-radius-sm)',
  '&:hover': {
    backgroundColor:
      'light-dark(var(--mantine-color-gray-0), var(--mantine-color-dark-6))',
  },
  '@media (hover: hover)': {
    '& [data-use]': { opacity: 0 },
    '&:hover [data-use], &:focus-within [data-use]': { opacity: 1 },
  },
};

/** One dagboard of the list: its line, which opens it, with Use beside it. */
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
  const lineId = useId();
  return (
    <Group
      justify="space-between"
      wrap="nowrap"
      gap="xs"
      pr={4}
      sx={DAGBOARD_ITEM_SX}
      data-testid="source-dagboard"
      data-dagboard={id}
    >
      <UnstyledButton
        onClick={onOpen}
        miw={0}
        flex={1}
        px="xs"
        py={4}
        aria-label={t('Open {name}', { name: id })}
        aria-describedby={line ? lineId : undefined}
        data-testid="source-dagboard-open"
      >
        <Text size="sm" truncate>
          {id}
        </Text>
        {line && (
          <Text id={lineId} size="xs" c="dimmed" truncate>
            {line}
          </Text>
        )}
      </UnstyledButton>
      <CardButton
        variant="subtle"
        onClick={onUse}
        aria-label={t('Use {name}', { name: id })}
        data-use=""
        data-testid="source-dagboard-use"
        style={{ flexShrink: 0 }}
      >
        {t('Use')}
      </CardButton>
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
    <Stack ref={list} tabIndex={-1} gap={0} data-testid="source-dagboards">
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
    <Stack gap={0} data-testid="source-dagboards">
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
