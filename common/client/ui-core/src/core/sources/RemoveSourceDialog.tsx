// Remove a source, which Settings' Sources opens for a source the user added: it first
// names the workspace's dagboards that use the source's Logic Bricks, and the source's own
// dagboards, which go from the app with it, and then offers to keep the versions those dagboards
// pin, so they keep working, frozen, or to remove those too, saying how many dagboards that breaks.
// Where nothing uses it, it's a plain confirmation. The app leaves the source's files as they are,
// and forgets the token of a private repo's source, if it kept one for it.
// Closing it, or removing the source, goes back to Settings' Sources.
import { useId, useState } from 'react';
import {
  Alert,
  Button,
  Group,
  List,
  Loader,
  Modal,
  Radio,
  Stack,
  Text,
} from '@mantine/core';
import type { WorkspaceSources } from '@microquant/api-core';
import { hostedRepo } from '@microquant/contracts/bundles';
import {
  BROWSER_NAMESPACE,
  type SourceDagboard,
  type SourceUsage,
} from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';
import CustomRadioGroup from '@microquant/ui-kit/core/custom/CustomRadioGroup.tsx';
import { useQuery } from '@tanstack/react-query';

import { useBackend } from '../backend/BackendProvider.tsx';
import { rejectionMessage } from '../backend/errors.ts';
import { useBusyFocus } from '../hooks/useBusyFocus.ts';
import useOverlayStore from '../hooks/useOverlayStore.ts';
import { openSettings } from '../user-settings/openSettings.ts';
import { useSourceChanges, useWorkspaceSources } from './workspace-sources.ts';

export function RemoveSourceDialog() {
  const { sources } = useSourceChanges();
  const overlay = useOverlayStore((state) =>
    state.activeOverlay?.type === 'removeWorkspaceSource'
      ? state.activeOverlay
      : undefined
  );
  if (!sources || !overlay) return null;
  // Each removal the user opens starts afresh
  return (
    <RemoveSource
      key={overlay.namespace}
      sources={sources}
      namespace={overlay.namespace}
    />
  );
}

function RemoveSource({
  sources,
  namespace,
}: {
  sources: WorkspaceSources;
  namespace: string;
}) {
  const { refresh } = useSourceChanges();
  const { hostTokens } = useBackend();
  const { data: listed } = useWorkspaceSources();
  const titleOf = (of: string) =>
    listed?.sources.find((source) => source.namespace === of)?.title ?? of;
  const usage = useQuery({
    queryKey: ['workspace-source-usage', namespace],
    // Its refusal, as the app words it
    queryFn: () =>
      sources.usage!(namespace).catch(async (error: unknown) => {
        throw new Error(await rejectionMessage(error));
      }),
    enabled: sources.usage !== undefined,
    // A read that fails says so at once, and the user may still remove it
    retry: false,
    gcTime: 0,
  });
  const [removePinned, setRemovePinned] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [failed, setFailed] = useState<string>();
  // Remove takes back the focus the browser takes from it while it's busy, where the removal fails
  const removeRef = useBusyFocus(removing);

  // Back to Settings' Sources, which lists what's left
  const close = () => openSettings('sources');

  const remove = async () => {
    setRemoving(true);
    setFailed(undefined);
    try {
      await sources.remove(namespace, removePinned ? { removePinned } : {});
      // A git source's namespace is its repo, whose own token goes with it
      const repo = hostedRepo(`https://${namespace}`);
      if (repo !== undefined) void hostTokens?.setSource?.(repo, undefined).catch(() => {});
      refresh();
      close();
    } catch (error) {
      setFailed(await rejectionMessage(error));
      setRemoving(false);
    }
  };

  const reading = sources.usage !== undefined && usage.isPending;
  return (
    <Modal
      opened
      // Once sent, the removal can't be called back, so the dialog stays until it ends, where a
      // failure shows: Cancel and every other way out wait for it
      onClose={() => {
        if (!removing) close();
      }}
      closeOnEscape={!removing}
      closeOnClickOutside={!removing}
      closeButtonProps={{ disabled: removing }}
      title={t('Remove {name}?', { name: titleOf(namespace) })}
      data-testid="remove-source-dialog"
    >
      <Stack gap="sm">
        {reading && (
          <Group gap="xs">
            <Loader size="xs" />
            <Text size="sm">{t('Reading what uses it…')}</Text>
          </Group>
        )}
        {usage.error && (
          <Alert color="red" title={t("Couldn't read what uses it")}>
            {usage.error.message}
          </Alert>
        )}
        {usage.data && (
          <Usage
            usage={usage.data}
            titleOf={titleOf}
            removePinned={removePinned}
            onChange={setRemovePinned}
          />
        )}
        <Text size="sm" c="dimmed">
          {t('The app forgets it, and leaves its files as they are.')}
        </Text>
        {failed && (
          <Alert color="red" title={t("Couldn't remove it")}>
            {failed}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={close} disabled={removing}>
            {t('Cancel')}
          </Button>
          <Button
            ref={removeRef}
            color="red"
            loading={removing}
            disabled={reading}
            onClick={() => void remove()}
            data-testid="remove-source-confirm"
          >
            {t('Remove')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** What removing it takes: the dagboards that use it, with the choice of their versions, and its own. */
function Usage({
  usage: { using, own },
  titleOf,
  removePinned,
  onChange,
}: {
  usage: SourceUsage;
  titleOf: (namespace: string) => string;
  removePinned: boolean;
  onChange: (removePinned: boolean) => void;
}) {
  const id = useId();
  return (
    <>
      {using.length > 0 && (
        <Stack gap="xs" data-testid="remove-source-using">
          <Text size="sm" id={`${id}-using`}>
            {t(
              '{count, plural, one {# dagboard of yours uses its Logic Bricks:} other {# dagboards of yours use its Logic Bricks:}}',
              { count: using.length }
            )}
          </Text>
          <List size="sm" spacing={2}>
            {using.map((dagboard) => (
              <List.Item key={`${dagboard.source}/${dagboard.id}`}>
                {dagboardText(dagboard, titleOf)}
              </List.Item>
            ))}
          </List>
          {/* Named by the line above the dagboards, which it's the choice for */}
          <CustomRadioGroup
            value={removePinned ? 'remove' : 'keep'}
            onChange={(value) => onChange(value === 'remove')}
            aria-labelledby={`${id}-using`}
          >
            <Stack gap="xs">
              <Radio
                value="keep"
                label={t('Keep the versions they use')}
                description={t(
                  'They keep working at the versions they pin, with no more updates.'
                )}
                data-testid="remove-source-keep"
              />
              <Radio
                value="remove"
                label={t('Remove those too')}
                description={t(
                  '{count, plural, one {# dagboard will break: its Logic Bricks will be missing.} other {# dagboards will break: their Logic Bricks will be missing.}}',
                  { count: using.length }
                )}
                data-testid="remove-source-pinned"
              />
            </Stack>
          </CustomRadioGroup>
        </Stack>
      )}
      {own.length > 0 && (
        <Stack gap="xs" data-testid="remove-source-own">
          <Text size="sm">{t('Its dagboards go from the app with it:')}</Text>
          <List size="sm" spacing={2}>
            {own.map((id) => (
              <List.Item key={id}>{id}</List.Item>
            ))}
          </List>
        </Stack>
      )}
    </>
  );
}

/** A dagboard, by name, with its source's title when it isn't the workspace's. */
function dagboardText(
  { source, id }: SourceDagboard,
  titleOf: (namespace: string) => string
): string {
  return source === BROWSER_NAMESPACE
    ? id
    : t('{dagboard} in {source}', { dagboard: id, source: titleOf(source) });
}
