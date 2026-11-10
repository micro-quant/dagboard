// The workspace's Python environment, in Settings' Environments, for a backend whose workspace's
// lock pins a release of the managed Python environment: the release its Logic Bricks run on, and
// "Environment update available" when the app has a newer one. Check recomputes every dagboard of
// the workspace on the newer release, apart from the workspace, and the dialog shows how each one's
// results compare with its saved ones; the lock moves to the newer release only once the user
// confirms. The libraries and dagboards brought in that need a newer release than the workspace's
// are named, with the update that brings it, or a reload where the app doesn't have it yet.
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  Alert,
  Box,
  Button,
  Group,
  Loader,
  Modal,
  ScrollArea,
  Stack,
  Text,
} from '@mantine/core';
import type { WorkspaceSources } from '@microquant/api-core';
import {
  compareEnvironmentReleases,
  type DagboardCheck,
  type EnvironmentCheck,
  type EnvironmentNeed,
  type EnvironmentStatus,
} from '@microquant/contracts/sources';
import { formatList, t } from '@microquant/model/core/i18n/locale';
import { useMergedRef } from '@mantine/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useBackend } from '../backend/BackendProvider.tsx';
import { rejectionMessage } from '../backend/errors.ts';
import { useBusyFocus } from '../hooks/useBusyFocus.ts';
import useOverlayStore from '../hooks/useOverlayStore.ts';
import { CardButton, SettingsGroup } from '../user-settings/SettingsParts.tsx';
import { openSettings } from '../user-settings/openSettings.ts';
import { useFocusReturnOnMount } from '../hooks/useFocusReturnOnMount.ts';
import { ListFailure, useRetryFocus } from './settings/ListFailure.tsx';
import { useKeptFailure } from '../hooks/useKeptFailure.ts';

const WORKSPACE_ENVIRONMENT_KEY = ['workspace-environment'];

/**
 * The workspace's environment release, for a backend that pins one, read again each time Settings
 * shows it: a restore or an import can change the lock between two openings.
 */
function useWorkspaceEnvironment() {
  const { workspaceSources } = useBackend();
  return useQuery({
    queryKey: WORKSPACE_ENVIRONMENT_KEY,
    queryFn: () => workspaceSources!.environment!(),
    enabled: workspaceSources?.environment !== undefined,
    refetchOnMount: 'always',
  });
}

/** Whether the backend pins the workspace's environment, so Settings has Environments. */
export function useHasEnvironment(): boolean {
  return useBackend().workspaceSources?.environment !== undefined;
}

/** The release the workspace's Logic Bricks run on, for Environments' line in the dialog's list, once it's read. */
export function useEnvironmentRelease(): string | undefined {
  const { data } = useWorkspaceEnvironment();
  return data && (data.pinned ?? data.running ?? data.current);
}

/** Environments' Python environment, as a ruled group, for a backend that pins one. */
export function PythonEnvironment() {
  const { workspaceSources } = useBackend();
  const { data, error, errorUpdatedAt, isFetching, refetch } =
    useWorkspaceEnvironment();
  const failure = useKeptFailure({ error, errorUpdatedAt, isFetching });
  // Once Try again reads the environment, its failure goes, and the focus with it moves to the
  // group. A failed read again of a release read before keeps that release, so the group counts as
  // read only once no read failed
  const { list, retried } = useRetryFocus<HTMLDivElement>(
    data !== undefined && !error
  );
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  if (workspaceSources?.environment === undefined) return null;
  const update = data?.update;
  const title = t('Python environment');
  return (
    <SettingsGroup>
      <Stack
        ref={list}
        component="section"
        aria-label={title}
        tabIndex={-1}
        gap={4}
        data-testid="workspace-environment"
      >
        <Group justify="space-between" wrap="nowrap">
          <Text size="sm" fw={500}>
            {title}
          </Text>
          {update !== undefined &&
            workspaceSources.checkEnvironment !== undefined && (
              <CardButton
                data-testid="environment-check"
                onClick={() =>
                  setActiveOverlay({
                    type: 'environmentUpdate',
                    release: update,
                  })
                }
              >
                {t('Check')}
              </CardButton>
            )}
        </Group>
        {failure.error && (
          <ListFailure
            text={t("Couldn't read the workspace's Python environment.")}
            failedAt={failure.failedAt}
            reading={isFetching}
            onRetry={() => {
              retried();
              void refetch();
            }}
            data-testid="environment-failed"
          />
        )}
        {data && <EnvironmentLines status={data} />}
      </Stack>
    </SettingsGroup>
  );
}

function EnvironmentLines({ status }: { status: EnvironmentStatus }) {
  const { pinned, running, current, update, needs } = status;
  const release = pinned ?? running ?? current;
  return (
    <>
      {release !== undefined && (
        <Text size="sm" data-testid="environment-release">
          {release}
        </Text>
      )}
      {pinned !== undefined && running !== undefined && running !== pinned && (
        <Text size="xs" c="dimmed" data-testid="environment-missing">
          {t(
            "This app doesn't have {pinned}, which the workspace pins, so the Logic Bricks run on {running}.",
            { pinned, running }
          )}
        </Text>
      )}
      {update !== undefined && (
        <Text size="xs" data-testid="environment-update">
          {t(
            'Environment update available: {update}. Check recomputes your dagboards on it first.',
            { update }
          )}
        </Text>
      )}
      {needs.map((need) => (
        <Text
          key={`${need.kind}/${need.name}`}
          size="xs"
          c="dimmed"
          data-testid="environment-need"
        >
          {needText(need, current)}
        </Text>
      ))}
    </>
  );
}

/**
 * What needs a newer release, and how to get it: the update to the app's release, where that's the
 * release needed or a newer one, or a newer release of the app.
 */
function needText(need: EnvironmentNeed, current: string | undefined): string {
  const what =
    need.kind === 'library'
      ? t('Library {name} needs {release}.', {
          name: need.name,
          release: need.release,
        })
      : t('Dagboard {name} was made on {release}.', {
          name: need.name,
          release: need.release,
        });
  return current !== undefined &&
    compareEnvironmentReleases(need.release, current) <= 0
    ? t('{what} Update the environment to run it as it was made.', { what })
    : t('{what} Reload when the app offers a newer release.', { what });
}

type Step =
  | { step: 'checking' }
  | { step: 'failed'; message: string }
  | { step: 'checked'; check: EnvironmentCheck; failed?: string };

/** The check of an environment update, which Check opens, and its confirmation. */
export function EnvironmentUpdateDialog() {
  const { workspaceSources } = useBackend();
  const overlay = useOverlayStore((state) =>
    state.activeOverlay?.type === 'environmentUpdate'
      ? state.activeOverlay
      : undefined
  );
  if (
    !overlay ||
    workspaceSources?.checkEnvironment === undefined ||
    workspaceSources.applyEnvironment === undefined
  ) {
    return null;
  }
  return (
    <EnvironmentUpdate
      key={overlay.release}
      sources={workspaceSources}
      release={overlay.release}
    />
  );
}

function EnvironmentUpdate({
  sources,
  release,
}: {
  sources: WorkspaceSources;
  release: string;
}) {
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>({ step: 'checking' });
  const [applying, setApplying] = useState(false);
  // Each check starts a flow, and closing ends it: an answer for an earlier flow is dropped
  const flow = useRef(0);

  const check = async () => {
    const current = ++flow.current;
    setStep({ step: 'checking' });
    try {
      const checked = await sources.checkEnvironment!(release);
      if (current === flow.current)
        setStep({ step: 'checked', check: checked });
    } catch (error) {
      if (current === flow.current) {
        setStep({ step: 'failed', message: await rejectionMessage(error) });
      }
    }
  };

  useEffect(() => {
    void check();
    return () => {
      flow.current++;
    };
  }, []);

  // Back to Settings' Environments, which shows the release the workspace runs
  const close = () => {
    flow.current++;
    openSettings('environments');
  };

  const apply = async () => {
    setApplying(true);
    try {
      const status = await sources.applyEnvironment!(release);
      queryClient.setQueryData(WORKSPACE_ENVIRONMENT_KEY, status);
      close();
    } catch (error) {
      const failed = await rejectionMessage(error);
      setStep((shown) =>
        shown.step === 'checked' ? { ...shown, failed } : shown
      );
      setApplying(false);
    }
  };

  // Mounted open and gone once closed, so Mantine can't give the focus back itself
  useFocusReturnOnMount();
  // Update takes back the focus the browser takes from it while it's busy, where the update fails
  const applyRef = useBusyFocus(applying);

  // What the check is doing, then what it found, said as each shows, since recomputing every
  // dagboard can take a while, and where the focus waits while Try again checks again, since the
  // button goes as it checks
  const status = useRef<HTMLDivElement>(null);
  // The button of the step the check ends at, which then takes the focus back
  const action = useRef<HTMLButtonElement>(null);
  const applyAction = useMergedRef(applyRef, action);
  const retrying = useRef(false);
  const retry = () => {
    retrying.current = true;
    flushSync(() => void check());
    status.current?.focus();
  };
  useEffect(() => {
    if (!retrying.current || step.step === 'checking') return;
    retrying.current = false;
    const active = document.activeElement;
    if (
      active === null ||
      active === document.body ||
      active === status.current
    ) {
      action.current?.focus();
    }
  }, [step.step]);

  return (
    <Modal
      opened
      // Once sent, the update can't be called back, so the dialog stays until it ends, where a
      // failure shows: Cancel and every other way out wait for it
      onClose={() => {
        if (!applying) close();
      }}
      closeOnEscape={!applying}
      closeOnClickOutside={!applying}
      closeButtonProps={{ disabled: applying }}
      title={t('Update the Python environment to {release}', { release })}
      size="lg"
    >
      <Box
        ref={status}
        role="status"
        tabIndex={-1}
        data-testid="environment-status"
      >
        {step.step === 'checking' && (
          <Group gap="sm" data-testid="environment-checking">
            <Loader size="sm" />
            <Text size="sm">
              {t('Recomputing your dagboards on {release}…', { release })}
            </Text>
          </Group>
        )}
        {step.step === 'checked' && (
          <Text size="sm" mb="md">
            {step.check.from === undefined
              ? t(
                  'Your dagboards were recomputed on {release}, and compared with their saved results. Nothing changes until you update.',
                  { release }
                )
              : t(
                  'Your dagboards were recomputed on {release}, and compared with their saved results from {from}. Nothing changes until you update.',
                  { release, from: step.check.from }
                )}
          </Text>
        )}
      </Box>
      {step.step === 'failed' && (
        <Stack>
          <Alert color="red" title={t("Couldn't check {release}", { release })}>
            {step.message}
          </Alert>
          <Group justify="flex-end">
            <Button variant="default" onClick={close}>
              {t('Close')}
            </Button>
            <Button
              ref={action}
              onClick={retry}
              data-testid="environment-retry"
            >
              {t('Try again')}
            </Button>
          </Group>
        </Stack>
      )}
      {step.step === 'checked' && (
        <Stack data-testid="environment-checked">
          <ScrollArea.Autosize mah={320}>
            <Stack gap={6}>
              {step.check.dagboards.length === 0 && (
                <Text size="sm" c="dimmed">
                  {t('The workspace has no dagboards.')}
                </Text>
              )}
              {step.check.dagboards.map((dagboard) => (
                <CheckedDagboard key={dagboard.id} dagboard={dagboard} />
              ))}
            </Stack>
          </ScrollArea.Autosize>
          {step.failed && (
            <Text size="sm" c="red" role="alert">
              {step.failed}
            </Text>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={close} disabled={applying}>
              {t('Cancel')}
            </Button>
            <Button
              ref={applyAction}
              onClick={() => void apply()}
              loading={applying}
              data-testid="environment-apply"
            >
              {t('Update to {release}', { release })}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

function CheckedDagboard({ dagboard }: { dagboard: DagboardCheck }) {
  const { id, outcome } = dagboard;
  return (
    <Stack
      gap={0}
      data-testid="environment-dagboard"
      data-dagboard={id}
      data-outcome={outcome}
    >
      <Text size="sm">{id}</Text>
      <Text size="xs" c={outcome === 'same' ? 'dimmed' : undefined}>
        {outcomeText(dagboard)}
      </Text>
    </Stack>
  );
}

function outcomeText({ outcome, bricks = [], message }: DagboardCheck): string {
  switch (outcome) {
    case 'same':
      return t('Same results.');
    case 'differs':
      return t('Different results from {bricks}.', {
        bricks: formatList(bricks),
      });
    case 'failed':
      return t("Couldn't compute it: {message}", { message: message ?? '' });
    case 'unsaved':
      return t('It computed, with no saved results to compare.');
  }
}
