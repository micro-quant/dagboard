// The sources packages may come from over the network, which the section calls package
// registries: none until the user adds npm's public registry, and Remove, which keeps the
// packages installed from it. A backend whose sources the user can't change lists them with no
// Add or Remove, in the edition's words. A change that's made takes away the button that had the
// focus, so the focus goes to where the user carries on, rather than to the page.
import { useRef } from 'react';
import { Button, Group, Input, Paper, Stack, Text } from '@mantine/core';
import type { ListedPackageSource } from '@microquant/api-core';
import { NPM_REGISTRY } from '@microquant/contracts/widget-packages';
import { formatDate, t } from '@microquant/model/core/i18n/locale';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { useBackend } from '../../../../core/backend/BackendProvider.tsx';
import { useBusyFocus } from '../../../../core/hooks/useBusyFocus.ts';
import {
  placesAfterGoing,
  refocusIfLost,
  useFocusChecks,
} from '../../../../core/utils/menu-focus.ts';
import { sourceName, type SourceKinds } from '../package-sources.ts';
import { useWidgetSources } from '../useWidgetSources.ts';
import { usePackageSourcesEditor } from './usePackageSourcesEditor.ts';

/**
 * The sources packages may come from over the network: none until the user adds npm's public
 * registry, and Remove, which keeps the packages installed from it.
 */
export function PackageSources() {
  const { widgets } = useBackend();
  const { kinds, words } = useWidgetSources();
  const { add: canAdd, remove: canRemove } = widgets!.sources!;
  const {
    sources,
    isPending,
    error,
    npmAdded,
    adding,
    removing,
    failed,
    addNpm,
    remove,
  } = usePackageSourcesEditor();
  // Where Add or Remove fails, the button pressed takes back the focus
  const busyRef = useBusyFocus<HTMLDivElement>(adding || removing);
  const keepFocus = useFocusChecks();
  const noneRef = useRef<HTMLParagraphElement>(null);

  // Once added, Add goes, and the registry added has the focus on its Remove
  const addOne = async () => {
    if (await addNpm()) {
      keepFocus(() =>
        refocusIfLost(() => [
          document.querySelector<HTMLElement>(
            `${REMOVE}[data-url="${NPM_REGISTRY}"]`
          ),
        ])
      );
    }
  };
  // Once removed, its row goes with its Remove: the next row's Remove has the focus, else the one
  // before, else None yet
  const removeOne = async (url: string, button: HTMLElement) => {
    const places = placesAfterGoing(button, REMOVE);
    if ((await remove(url)) && places) {
      keepFocus(() => refocusIfLost(() => [...places(), noneRef.current]));
    }
  };

  return (
    <Input.Wrapper
      ref={busyRef}
      label={t('Package registries')}
      description={
        canAdd
          ? t(
              'Where packages may be downloaded from. The app downloads none until you add a registry. A package installed from one is pinned by its SHA-256 and kept with the workspace, and removing the registry keeps it.'
            )
          : words.sourcesHelp
      }
    >
      {!isPending && error === null && sources.length === 0 && (
        <Text
          ref={noneRef}
          size="sm"
          mt={4}
          tabIndex={-1}
          data-testid="no-package-sources"
        >
          {t('None yet.')}
        </Text>
      )}
      <Stack gap="xs" mt={4}>
        {sources.map((source) => (
          <PackageSourceRow
            key={source.url}
            source={source}
            kinds={kinds}
            // A source of the edition's own isn't the user's to remove
            removable={!!canRemove && source.kind === 'npm'}
            removing={removing}
            onRemove={(button) => void removeOne(source.url, button)}
          />
        ))}
      </Stack>
      {canAdd && !isPending && error === null && !npmAdded && (
        <Group gap="xs" mt="xs">
          <Button
            variant="default"
            size="xs"
            fw={400}
            leftSection={
              <CustomIconWrapper icon="tabler:brand-npm" size="sm" />
            }
            loading={adding}
            data-testid="add-npm-source"
            onClick={() => void addOne()}
          >
            {t("Add npm's public registry")}
          </Button>
        </Group>
      )}
      {error !== null && (
        <Text size="xs" c="red" mt={4} data-testid="package-sources-failed">
          {t("Couldn't list the package registries.")}
        </Text>
      )}
      {failed !== undefined && (
        <Text size="xs" c="red" mt={4} data-testid="package-source-failed">
          {t("Couldn't change the package registries: {error}", {
            error: failed,
          })}
        </Text>
      )}
    </Input.Wrapper>
  );
}

/** The registries' Remove buttons, among which the focus moves as one goes. */
const REMOVE = '[data-testid="remove-package-source"]';

/**
 * A source: its name, its host with when it was added or the edition's detail, and Remove, named
 * for the source, since a screen reader may list the buttons without their rows.
 */
function PackageSourceRow({
  source,
  kinds,
  removable,
  removing,
  onRemove,
}: {
  source: ListedPackageSource;
  kinds: SourceKinds;
  removable: boolean;
  removing: boolean;
  onRemove: (button: HTMLElement) => void;
}) {
  const name = sourceName(source, kinds);
  return (
    <Paper withBorder p="xs" data-testid="package-source">
      <Group justify="space-between" wrap="nowrap">
        <Stack gap={2}>
          <Text size="sm" fw={500}>
            {name}
          </Text>
          <Text size="xs" c="dimmed">
            {new URL(source.url).host}
            {source.kind === 'npm'
              ? `, ${t('added on {date}', { date: formatDate(new Date(source.added)) })}`
              : kinds[source.kind] && `, ${kinds[source.kind]!.detail}`}
          </Text>
        </Stack>
        {removable && (
          <Button
            variant="subtle"
            color="red"
            size="xs"
            loading={removing}
            aria-label={t('Remove {name}', { name })}
            data-url={source.url}
            data-testid="remove-package-source"
            onClick={(event) => onRemove(event.currentTarget)}
          >
            {t('Remove')}
          </Button>
        )}
      </Group>
    </Paper>
  );
}
