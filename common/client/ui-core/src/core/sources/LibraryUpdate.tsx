// A git library's update across the workspace, which opens once the user trusted a newer commit of
// the library, as Check for updates in Settings' Sources does for a git source.
//
// One step checks every dagboard of the workspace that uses the library at another commit, at the
// new one: its Logic Bricks' inputs and outputs, then its results recomputed beside its saved ones.
// The dagboards that pass move to the new commit at once, so the workspace keeps one version of
// the library, and the summary names those that need a choice, each to open and map by hand with
// Replace brick…, since their Logic Bricks changed or their results differ. The others are left as
// they were. When no dagboard uses another commit, it goes straight back to Settings' Sources.
//
// Edit mode's libraries banner opens it too, once the open dagboard's bricks moved in its unsaved
// changes, which saving keeps: the check then leaves that dagboard out, since what's stored of it
// isn't what the user edits, and closing goes back to it.
//
// A dagboard brought into the workspace at another version opens it too, once the user chose its
// version, and closing goes back to it.
//
// Settings' Previous versions opens it to roll the workspace's lock back to an earlier state, for
// each library whose version differs in turn, which the same check moves back, off the forks that
// replaced the library since too.
//
// Edit this brick opens it once it made a fork, a commit of the user's own on the library, which
// then replaces the library across the workspace, as npm's `overrides` replaces a package: the
// other dagboards that use the library, at its repo's commits or the fork's earlier ones, are
// checked with the fork, and those that pass move to it.
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  Alert,
  Anchor,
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
import type { LibraryDagboardCheck } from '@microquant/contracts/sources';
import { formatList, t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../backend/BackendProvider.tsx';
import { rejectionMessage } from '../backend/errors.ts';
import useAppRouter from '../hooks/useAppRouter.tsx';
import { useFocusReturnOnMount } from '../hooks/useFocusReturnOnMount.ts';
import useOverlayStore from '../hooks/useOverlayStore.ts';
import { useScope } from '../tenant/TenantProvider.tsx';
import { openSettings } from '../user-settings/openSettings.ts';
import { useSourceChanges } from './workspace-sources.ts';

/** What the update did: the dagboards it moved, by id, and those that need the user's choice. */
export interface LibraryUpdateSummary {
  updated: string[];
  choices: LibraryDagboardCheck[];
}

type Step =
  | { step: 'updating' }
  | { step: 'failed'; message: string }
  | { step: 'done'; summary: LibraryUpdateSummary };

/** The summary's line: how many dagboards moved, and how many need a choice. */
export function summaryText({
  updated,
  choices,
}: LibraryUpdateSummary): string {
  const moved = t(
    '{count, plural, one {# dagboard updated} other {# dagboards updated}}',
    { count: updated.length }
  );
  if (choices.length === 0) return `${moved}.`;
  return t(
    '{moved}, {count, plural, one {# needs a choice} other {# need a choice}}.',
    {
      moved,
      count: choices.length,
    }
  );
}

/** Why a dagboard needs a choice, by its check's outcome. */
export function choiceText({
  outcome,
  bricks = [],
  message,
}: LibraryDagboardCheck): string {
  switch (outcome) {
    case 'api':
      return t(
        'The new version removes {bricks} or changes {count, plural, one {its} other {their}} inputs or outputs: map its nodes with Replace brick….',
        { bricks: formatList(bricks), count: bricks.length }
      );
    case 'differs':
      return t('Different results from {bricks}.', {
        bricks: formatList(bricks),
      });
    case 'failed':
      return t("Couldn't compute it: {message}", { message: message ?? '' });
    case 'passes':
      return t('Same results.');
  }
}

/** What the summary says of the check with the user's change `version`, a fork, by whether some dagboards need a choice. */
export function checkedWithFork(version: string, choices: boolean): string {
  return choices
    ? t(
        'Each was checked with your change {version}, its Logic Bricks and then its results. Those that passed use it now; the others stay on the library as they were until you choose.',
        { version }
      )
    : t(
        'Each was checked with your change {version}, its Logic Bricks and then its results, and now uses it.',
        { version }
      );
}

/** The update of a git library across the workspace, which the libraryUpdate overlay opens. */
export function LibraryUpdateDialog() {
  const { workspaceSources } = useBackend();
  const overlay = useOverlayStore((state) =>
    state.activeOverlay?.type === 'libraryUpdate'
      ? state.activeOverlay
      : undefined
  );
  if (
    !overlay ||
    workspaceSources?.checkLibraryUpdate === undefined ||
    workspaceSources.applyLibraryUpdate === undefined
  ) {
    return null;
  }
  return (
    <LibraryUpdate
      key={`${overlay.repo}@${overlay.to}`}
      sources={workspaceSources}
      repo={overlay.repo}
      to={overlay.to}
      version={overlay.version}
      editing={overlay.editing}
      broughtIn={overlay.broughtIn}
      next={overlay.next}
      rollBack={overlay.rollBack}
      forks={overlay.forks}
      fork={overlay.fork}
    />
  );
}

function LibraryUpdate({
  sources,
  repo,
  to,
  version,
  editing,
  broughtIn,
  next = [],
  rollBack = false,
  forks,
  fork = false,
}: {
  sources: WorkspaceSources;
  repo: string;
  to: string;
  version: string;
  /** From edit mode's libraries banner: the open dagboard, by its id where it's the workspace's. */
  editing?: { dagboard?: string };
  /** The id of the dagboard brought into the workspace whose version the user chose, which is open. */
  broughtIn?: string;
  /** The libraries to update next, for the dagboard brought in, or rolled back. */
  next?: { repo: string; to: string; version: string; forks?: string[] }[];
  /** Whether it moves the library back to an earlier version, from Settings' Previous versions. */
  rollBack?: boolean;
  /** The user's own commits on the library the dagboards move off too, as a rollback names them. */
  forks?: string[];
  /** Whether `to` is the user's own commit, a fork, which Edit this brick made. */
  fork?: boolean;
}) {
  const { refresh } = useSourceChanges();
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const [step, setStep] = useState<Step>({ step: 'updating' });
  // Each run starts a flow, and closing ends it: an answer for an earlier flow is dropped
  const flow = useRef(0);

  // On to the next library's update, or back to the open dagboard, from its banner or brought in,
  // or else to Settings' Sources, which shows the version each source is at
  const close = () => {
    flow.current++;
    const [following, ...rest] = next;
    if (following !== undefined) {
      setActiveOverlay({
        type: 'libraryUpdate',
        ...following,
        ...(broughtIn !== undefined && { broughtIn }),
        ...(rollBack && { rollBack }),
        next: rest,
      });
    } else if (editing === undefined && broughtIn === undefined) {
      openSettings('sources');
    } else setActiveOverlay(null);
  };
  // The dagboard the check leaves out, since it uses the version already, or what's stored of it isn't what the user edits
  const others = editing !== undefined || broughtIn !== undefined;

  const update = async () => {
    const current = ++flow.current;
    setStep({ step: 'updating' });
    try {
      const checked = await sources.checkLibraryUpdate!({
        repo,
        to,
        ...(editing?.dagboard !== undefined && { except: [editing.dagboard] }),
        ...(forks !== undefined && { forks }),
      });
      if (current !== flow.current) return;
      if (checked.dagboards.length === 0) {
        close();
        return;
      }
      const passed = checked.dagboards
        .filter(({ outcome }) => outcome === 'passes')
        .map(({ id }) => id);
      const { updated } =
        passed.length === 0
          ? { updated: [] }
          : await sources.applyLibraryUpdate!({
              repo,
              to,
              dagboards: passed,
              ...(forks !== undefined && { forks }),
            });
      if (current !== flow.current) return;
      if (updated.length > 0) refresh();
      setStep({
        step: 'done',
        summary: {
          updated,
          choices: checked.dagboards.filter(
            ({ outcome }) => outcome !== 'passes'
          ),
        },
      });
    } catch (error) {
      if (current === flow.current) {
        setStep({ step: 'failed', message: await rejectionMessage(error) });
      }
    }
  };

  useEffect(() => {
    void update();
    return () => {
      flow.current++;
    };
  }, []);

  // Mounted open and gone once closed, so Mantine can't give the focus back itself
  useFocusReturnOnMount();

  // What the update is doing, then what it did, said as each shows, since recomputing every
  // dagboard can take a while, and where the focus waits while Try again runs again, since the
  // button goes as it runs
  const status = useRef<HTMLDivElement>(null);
  // The button of the step the update ends at, which then takes the focus back
  const action = useRef<HTMLButtonElement>(null);
  const retrying = useRef(false);
  const retry = () => {
    retrying.current = true;
    flushSync(() => void update());
    status.current?.focus();
  };
  useEffect(() => {
    if (!retrying.current || step.step === 'updating') return;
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
      onClose={close}
      title={
        rollBack
          ? t('Roll {repo} back to {version} across your dagboards', {
              repo,
              version,
            })
          : fork
            ? t('Use your change to {repo} across your dagboards', { repo })
            : t('Update {repo} across your dagboards', { repo })
      }
      size="lg"
    >
      <Box
        ref={status}
        role="status"
        tabIndex={-1}
        data-testid="library-update-status"
      >
        {step.step === 'updating' && (
          <Group gap="sm" data-testid="library-update-checking">
            <Loader size="sm" />
            <Text size="sm">
              {fork
                ? t(
                    'Checking your other dagboards that use {repo} with your change {version}…',
                    { repo, version }
                  )
                : !others
                  ? t('Checking your dagboards that use {repo} at {version}…', {
                      repo,
                      version,
                    })
                  : t(
                      'Checking your other dagboards that use {repo} at {version}…',
                      { repo, version }
                    )}
            </Text>
          </Group>
        )}
        {step.step === 'done' && (
          <Text size="sm" fw={500} data-testid="library-update-summary">
            {summaryText(step.summary)}
          </Text>
        )}
      </Box>
      {step.step === 'failed' && (
        <Stack>
          <Alert
            color="red"
            title={
              fork
                ? t("Couldn't use your change {version} to {repo} across your dagboards", {
                    repo,
                    version,
                  })
                : t("Couldn't update {repo} to {version}", { repo, version })
            }
          >
            {step.message}
          </Alert>
          <Group justify="flex-end">
            <Button variant="default" onClick={close}>
              {t('Close')}
            </Button>
            <Button
              ref={action}
              onClick={retry}
              data-testid="library-update-retry"
            >
              {t('Try again')}
            </Button>
          </Group>
        </Stack>
      )}
      {step.step === 'done' && (
        <Stack mt="sm" data-testid="library-update-done">
          {broughtIn !== undefined && (
            <Text size="sm" data-testid="library-update-brought-in">
              {t('{name} uses {version}, as it was built.', {
                name: broughtIn,
                version,
              })}
            </Text>
          )}
          {editing !== undefined && (
            <Text size="sm" data-testid="library-update-editing">
              {fork
                ? t(
                    'This dagboard uses your change {version} now, in its unsaved changes: save it to keep them.',
                    { version }
                  )
                : t(
                    'This dagboard uses {version} now, in its unsaved changes: save it to keep them.',
                    { version }
                  )}
            </Text>
          )}
          <Text size="sm">
            {fork
              ? checkedWithFork(version, step.summary.choices.length > 0)
              : step.summary.choices.length === 0
                ? t(
                    'Each was checked at {version}, its Logic Bricks and then its results, and now uses it.',
                    { version }
                  )
                : t(
                    'Each was checked at {version}, its Logic Bricks and then its results. Those that passed use it now; the others stay as they were until you choose.',
                    { version }
                  )}
          </Text>
          {step.summary.choices.length > 0 && (
            <ScrollArea.Autosize mah={320}>
              <Stack gap={6}>
                {step.summary.choices.map((dagboard) => (
                  <ChoiceDagboard key={dagboard.id} dagboard={dagboard} />
                ))}
              </Stack>
            </ScrollArea.Autosize>
          )}
          <Group justify="flex-end">
            <Button
              ref={action}
              onClick={close}
              data-testid="library-update-close"
            >
              {t('OK')}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

/** A dagboard that needs a choice: why, and Open, which opens it to edit. */
function ChoiceDagboard({ dagboard }: { dagboard: LibraryDagboardCheck }) {
  const scope = useScope();
  const { push } = useAppRouter();
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const { id, outcome } = dagboard;
  return (
    <Group
      justify="space-between"
      wrap="nowrap"
      align="flex-start"
      data-testid="library-update-choice"
      data-dagboard={id}
      data-outcome={outcome}
    >
      <Box miw={0}>
        <Text size="sm">{id}</Text>
        <Text size="xs">{choiceText(dagboard)}</Text>
      </Box>
      <Anchor
        component="button"
        size="xs"
        style={{ flexShrink: 0 }}
        onClick={() => {
          setActiveOverlay(null);
          push(scope.links.storedDashboard(scope.org, scope.privateBucket, id));
        }}
        data-testid="library-update-open"
      >
        {t('Open')}
      </Anchor>
    </Group>
  );
}
