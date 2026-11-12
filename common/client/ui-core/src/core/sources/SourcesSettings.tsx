// Settings' Sources, for a backend with them: the sources of bricks and dagboards, the browser
// workspace first and the app's own libraries last, one line each in a box of its own height that
// scrolls, so that many sources don't stretch the dialog, under Add source, which stays in view.
// A source's line says its name, its kind and its version, with its access as an icon, read-write
// or read-only, which the backend finds from the place as it's added and again on each read, and
// the user doesn't choose; a git source's read-write icon names the branch its saves are committed
// and pushed to. A line that needs the user, such as a source that couldn't be read, or a folder the
// browser no longer lets the app write to, as after a reload, has a warning icon that says why.
// A click on the line shows the rest: where the source is, a local git clone's branch and files to
// commit, whether its code came from outside, and its actions. A folder the browser no longer lets
// the app write to is allowed again with a click, and one the app reads at a version, such as a git
// repo at a commit, is checked for updates. A source's Dagboards lists its dagboards, each to open in
// it, or to Use, a copy in the workspace. A source the user added can be removed, which leaves its
// files as they are, once Remove has named the dagboards that use it. The app's own libraries are
// read-only, at their release, and can't be removed. Where the app has default sources instead,
// they list after the sources the user added, read-only, each with the sample dagboards it holds to
// open or Use: a new workspace starts with them, and the user may remove them, which a button below
// the list adds back, at the release the app names. Add source, Check for updates and Use take the
// dialog's place until they close.
// Its rows, their parts and their actions are in settings/, beside it.
import { Box, Group, ScrollArea, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import useOverlayStore from '../hooks/useOverlayStore.ts';
import {
  CardButton,
  SETTINGS_RULE,
  SettingsGroup,
} from '../user-settings/SettingsParts.tsx';
import { BuiltInRow } from './settings/BuiltInRow.tsx';
import { ListFailure, useRetryFocus } from './settings/ListFailure.tsx';
import { useKeptFailure } from '../hooks/useKeptFailure.ts';
import { SourceRow } from './settings/SourceRow.tsx';
import { useSourceChange } from './settings/useSourceChange.ts';
import { useSourceChanges, useWorkspaceSources } from './workspace-sources.ts';

/** How many sources the user added, for Sources' line in the dialog's list, or undefined before they're listed. */
export function useAddedSources(): number | undefined {
  const { data } = useWorkspaceSources();
  return data === undefined ? undefined : data.sources.length - 1;
}

/** The list's height at most, about ten lines, past which it scrolls. */
const SOURCES_LIST_HEIGHT = 320;

/** Sources' Trusted sources: a ruled group, with Add source above the list, which scrolls. */
export function TrustedSources() {
  const { data, error, errorUpdatedAt, isFetching, refetch } =
    useWorkspaceSources();
  const failure = useKeptFailure({ error, errorUpdatedAt, isFetching });
  const { list, retried } = useRetryFocus<HTMLDivElement>(data !== undefined);
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const title = t('Trusted sources');
  return (
    <SettingsGroup>
      <Box component="section" aria-label={title}>
        <Group justify="space-between" wrap="nowrap" mb="xs">
          <Text size="sm" fw={500}>
            {title}
          </Text>
          <CardButton
            data-testid="add-workspace-source"
            onClick={() => setActiveOverlay({ type: 'addWorkspaceSource' })}
          >
            {t('Add source')}
          </CardButton>
        </Group>
        {failure.error && (
          <Box mb="xs">
            <ListFailure
              text={t("Couldn't list the sources.")}
              failedAt={failure.failedAt}
              reading={isFetching}
              onRetry={() => {
                retried();
                void refetch();
              }}
              data-testid="workspace-sources-failed"
            />
          </Box>
        )}
        <ScrollArea.Autosize
          mah={SOURCES_LIST_HEIGHT}
          type="auto"
          offsetScrollbars="y"
          // Its rows as wide as the list, so that a long line ends in "…" rather than widening the
          // rows past the list's edge: Mantine's own rule makes an autosized area's content as wide
          // as its widest line, which a phone's width then scrolls sideways
          styles={{ content: { '&&&': { minWidth: 0 } } }}
          data-testid="workspace-sources-list"
          style={{
            border: SETTINGS_RULE,
            borderRadius: 'var(--mantine-radius-md)',
          }}
        >
          <Box ref={list} data-testid="workspace-sources">
            {data?.sources.map((source) => (
              <SourceRow key={source.namespace} source={source} />
            ))}
            {data?.builtIn?.map((source) => (
              <BuiltInRow key={source.library} source={source} />
            ))}
          </Box>
        </ScrollArea.Autosize>
        {(data?.missingDefaults?.length ?? 0) > 0 && <AddDefaultsBack />}
      </Box>
    </SettingsGroup>
  );
}

/** Add the default libraries back, under the list, while the workspace lacks one, with why it failed. */
function AddDefaultsBack() {
  const { sources, refresh } = useSourceChanges();
  const { failed, busy, change } = useSourceChange(refresh);
  if (sources?.addDefaults === undefined) {
    return null;
  }
  return (
    <Group justify="flex-end" gap="xs" mt="xs" wrap="wrap">
      {failed && (
        <Text size="xs" c="red" role="alert" data-testid="add-defaults-failed">
          {failed}
        </Text>
      )}
      <CardButton
        disabled={busy}
        onClick={() => void change(() => sources.addDefaults!())}
        data-testid="add-default-sources"
      >
        {t('Add the default libraries back')}
      </CardButton>
    </Group>
  );
}
