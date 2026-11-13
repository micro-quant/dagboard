// A dagboard or a brick of a source the app may not write to, such as a git repo, or a
// folder the user added read-only, which opens read-only with this banner over it. A brick's
// "Copy code" copies its code for the user to paste elsewhere by hand, since the app never
// copies a brick between sources: a copy can't carry what its code imports. A dagboard's
// "Save a copy to…" copies it into a source the app may write to, the workspace first, with the
// data files it and its bricks name, pinning a git source's bricks it uses to the commit the source
// is at; the backend refuses a plain-file source's dagboard that uses its own bricks. A dry run
// shows what the copy carries first, and a copy out of a source whose code came from outside the
// app is the user trusting it. The copy then opens. Use is that copy into the workspace,
// as Settings' Sources offers it too. A copy into the workspace runs the workspace's version of
// each git library it uses, where it passes the check there; where it doesn't, the dialog asks the
// user to update the workspace to the dagboard's version or leave the dagboard in its source
// (VersionChoice.tsx). The dialog reports inline and shows no Iconify icon, as Add a source doesn't.
import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Group,
  List,
  Loader,
  Modal,
  Select,
  Stack,
  Text,
} from '@mantine/core';
import {
  BROWSER_NAMESPACE,
  type CopiedFile,
  type CopyDagboardResponse,
  type LibraryVersionChoice,
  type Source,
} from '@microquant/contracts/sources';
import { formatList, t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../backend/BackendProvider.tsx';
import { rejectionMessage } from '../backend/errors.ts';
import useAppRouter from '../hooks/useAppRouter.tsx';
import { useBusyFocus } from '../hooks/useBusyFocus.ts';
import useOverlayStore from '../hooks/useOverlayStore.ts';
import { useScope } from '../tenant/TenantProvider.tsx';
import { useSourceChanges, useWorkspaceSources } from './workspace-sources.ts';
import { useFocusReturnOnMount } from '../hooks/useFocusReturnOnMount.ts';
import { CopyText } from '../common/CopyText.tsx';
import { choiceVersion, VersionChoices } from './VersionChoice.tsx';

/** A data file the copy reads, and what the copy does with it. */
function fileText({ path, state }: CopiedFile): string {
  return t(
    '{path} ({state, select, copy {copied} same {there already, with the same contents} other {there already, with other contents}})',
    { path, state }
  );
}

/** Why the app may not write to a source, as the banner's message selects it. */
function whyReadOnly(source: Source): string {
  return source.default === true
    ? 'default'
    : source.kind === 'git'
    ? 'repo'
    : source.kind === 'cloud' && source.untrusted
      ? 'shared'
      : source.access === 'read-only'
        ? 'added'
        : 'other';
}

/** What the banner is over: a dagboard, by its id, or a brick, by its name and its code. */
type SourceCopied =
  | { kind: 'dagboard'; id: string }
  | { kind: 'brick'; name: string; code: string };

export function ReadOnlySourceBanner({
  source,
  org,
  copied,
}: {
  source: Source;
  org: string;
  copied: SourceCopied;
}) {
  const [copying, setCopying] = useState(false);
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const name = copied.kind === 'brick' ? copied.name : copied.id;
  return (
    <>
      <Alert
        color="gray"
        radius={0}
        title={t('{source} is read-only', { source: source.title })}
        data-testid="read-only-source-banner"
        className="display-none-during-browser-print"
      >
        <Stack gap="xs">
          <Text size="sm">
            {t(
              "{name} is in {source}, and {why, select, default {the app's default sources are never written to} repo {repos are never written to} shared {it may be someone else's folder, read as you reviewed it and never written to} added {you added it read-only} other {it can no longer be written to}}, so it opens read-only.",
              { name, source: source.title, why: whyReadOnly(source) }
            )}{' '}
            {copied.kind === 'brick'
              ? t(
                  "Logic Bricks can't be copied to another source, since a copy can't bring what its code imports. Copy its code, with what it imports, to use it elsewhere."
                )
              : t('Save a copy to change it.')}
          </Text>
          <Group gap="sm">
            {copied.kind === 'brick' ? (
              <CopyText value={copied.code}>
                {({ copied: done, copy, feedback }) => (
                  <>
                    <Button
                      size="xs"
                      variant="default"
                      onClick={copy}
                      data-testid="copy-brick-code"
                    >
                      {done ? t('Copied') : t('Copy code')}
                    </Button>
                    {feedback}
                  </>
                )}
              </CopyText>
            ) : (
              <>
                <Button
                  size="xs"
                  onClick={() =>
                    setActiveOverlay({
                      type: 'useSourceDagboard',
                      namespace: source.namespace,
                      id: copied.id,
                    })
                  }
                  data-testid="use-source-dagboard"
                >
                  {t('Use')}
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => setCopying(true)}
                  data-testid="save-copy-to"
                >
                  {t('Save a copy to…')}
                </Button>
              </>
            )}
          </Group>
        </Stack>
      </Alert>
      {copying && copied.kind === 'dagboard' && (
        <SaveCopyDialog
          source={source}
          org={org}
          id={copied.id}
          onClose={() => setCopying(false)}
        />
      )}
    </>
  );
}

/**
 * Save a copy of a source's dagboard, into a source the user chooses, or with `to`, Use, which
 * copies it into that source alone, the workspace. `onClose` follows a copy, and Cancel too, unless
 * `onCancel` is given.
 */
export function SaveCopyDialog({
  source,
  org,
  id,
  to: fixed,
  onClose,
  onCancel = onClose,
}: {
  source: Source;
  org: string;
  /** The dagboard's id. */
  id: string;
  /** The one source it's copied into, for Use. */
  to?: string;
  onClose: () => void;
  onCancel?: () => void;
}) {
  const { workspaceSources } = useBackend();
  const { privateBucket, links } = useScope();
  const { refresh } = useSourceChanges();
  const { push } = useAppRouter();
  const { data: listed } = useWorkspaceSources();
  const targets = (listed?.sources ?? []).filter(
    ({ namespace, status }) => namespace !== source.namespace && status.writable
  );
  const [chosen, setChosen] = useState<string>();
  // The workspace first, once the sources are read
  const to = fixed ?? chosen ?? targets[0]?.namespace;
  const [planned, setPlanned] = useState<CopyDagboardResponse>();
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  // The libraries whose check at the workspace's version failed, for the user's choice
  const [choices, setChoices] = useState<LibraryVersionChoice[]>();
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const conflicts =
    planned !== undefined &&
    planned.data.some(({ state }) => state === 'conflict');
  const title = listed?.sources.find(
    ({ namespace }) => namespace === to
  )?.title;

  // The dagboard's copy into `to`
  const copyInto = (
    to: string,
    as: { dryRun: true } | { trust?: true; align?: true }
  ) => workspaceSources!.copyDagboard({ from: source.namespace, id, to, ...as });
  const trust = source.untrusted ? { trust: true as const } : {};

  // The copy, open
  const opened = (copied: CopyDagboardResponse) => {
    refresh();
    onClose();
    push(
      links.storedDashboard(
        org,
        to === BROWSER_NAMESPACE ? privateBucket : to!,
        copied.id
      )
    );
  };

  // What the copy would carry into the source chosen, read again as the choice changes
  useEffect(() => {
    if (to === undefined) return;
    let current = true;
    setPlanned(undefined);
    setFailed(undefined);
    copyInto(to, { dryRun: true }).then(
      (plan) => current && setPlanned(plan),
      async (error) => {
        const message = await rejectionMessage(error);
        if (current) setFailed(message);
      }
    );
    return () => {
      current = false;
    };
  }, [workspaceSources, source.namespace, id, to]);

  // Into the workspace, on its versions of the git libraries, unless the user chooses otherwise
  const copy = async () => {
    setBusy(true);
    setFailed(undefined);
    try {
      const copied = await copyInto(to!, {
        ...trust,
        ...(to === BROWSER_NAMESPACE && { align: true }),
      });
      if (copied.choices !== undefined && copied.choices.length > 0) {
        setChoices(copied.choices);
        setBusy(false);
        return;
      }
      opened(copied);
    } catch (error) {
      setFailed(await rejectionMessage(error));
      setBusy(false);
    }
  };

  // The dagboard copied as built, then the workspace's update to its version of each library
  // chosen, which checks the workspace's other dagboards that use it
  const update = async () => {
    setBusy(true);
    setFailed(undefined);
    try {
      const copied = await copyInto(to!, trust);
      opened(copied);
      const [first, ...rest] = choices!.map(({ repo, dagboard, dagboardTag }) => ({
        repo,
        to: dagboard,
        version: choiceVersion(dagboard, dagboardTag),
      }));
      setActiveOverlay({
        type: 'libraryUpdate',
        ...first!,
        broughtIn: copied.id,
        next: rest,
      });
    } catch (error) {
      setFailed(await rejectionMessage(error));
      setBusy(false);
    }
  };

  // The dagboard left in its source, open there, where it runs as built
  const leave = () => {
    onClose();
    push(links.storedDashboard(org, source.namespace, id));
  };

  // Mounted open and gone once closed, so Mantine can't give the focus back itself
  useFocusReturnOnMount();
  // The copy's button takes back the focus the browser takes from it while it's busy, where it fails
  const copyRef = useBusyFocus(busy);

  return (
    <Modal
      opened
      // Once sent, the copy can't be called back, and it opens the copy when it ends, so the dialog
      // stays until then, where a failure shows: Cancel and every other way out wait for it
      onClose={() => {
        if (!busy) onCancel();
      }}
      closeOnEscape={!busy}
      closeOnClickOutside={!busy}
      closeButtonProps={{ disabled: busy }}
      title={
        fixed === undefined
          ? t('Save a copy of {name}', { name: id })
          : t('Use {name}', { name: id })
      }
      size="lg"
    >
      <Stack data-testid="save-copy-dialog">
        {choices !== undefined ? (
          <>
            <VersionChoices
              name={id}
              source={source.title}
              choices={choices}
              busy={busy}
              onUpdate={() => void update()}
              onLeave={leave}
            />
            {failed && (
              <Alert color="red" title={t('No copy')}>
                {failed}
              </Alert>
            )}
          </>
        ) : (
          <>
            {fixed !== undefined ? (
              <Text size="sm">
                {t('A copy of it goes in {source}, where you can change it.', {
                  source: title ?? '',
                })}
              </Text>
            ) : targets.length === 0 ? (
              <Text size="sm">
                {t(
                  'No other source can be written to. Add a read-write source first.'
                )}
              </Text>
            ) : (
              <Select
                label={t('To')}
                data={targets.map(({ namespace, title }) => ({
                  value: namespace,
                  label: title,
                }))}
                value={to ?? null}
                onChange={(value) => setChosen(value ?? undefined)}
                allowDeselect={false}
                data-testid="save-copy-target"
              />
            )}
            {to !== undefined && planned === undefined && failed === undefined && (
              <Group gap="sm">
                <Loader size="sm" />
                <Text size="sm">{t('Checking what the copy includes…')}</Text>
              </Group>
            )}
            {planned !== undefined && (
              <Stack gap={4} data-testid="save-copy-plan">
                <Text size="sm">
                  {planned.pinned.length === 0
                    ? t("It uses none of {source}'s Logic Bricks.", {
                        source: source.title,
                      })
                    : t(
                        'It uses these Logic Bricks of {source}, pinned to its current commit, without copying them:',
                        { source: source.title }
                      )}
                </Text>
                {planned.pinned.length > 0 && (
                  <List size="sm">
                    {planned.pinned.map(({ from, to: pinned }) => (
                      <List.Item key={from}>
                        <Text span ff="monospace" size="sm">
                          {pinned}
                        </Text>
                      </List.Item>
                    ))}
                  </List>
                )}
                {planned.data.length > 0 && (
                  <Text size="sm">
                    {t('Data files it reads: {files}.', {
                      files: formatList(planned.data.map(fileText)),
                    })}
                  </Text>
                )}
              </Stack>
            )}
            {planned !== undefined && source.untrusted && !conflicts && (
              <Text size="sm" data-testid="save-copy-trust">
                {t(
                  "Its code is from outside the app. Saving a copy in {source} trusts it and runs it with the workspace's code.",
                  { source: title ?? '' }
                )}
              </Text>
            )}
            {conflicts && (
              <Alert
                color="orange"
                title={t('{source} has other files by these names', {
                  source: title ?? '',
                })}
              >
                {t(
                  'Nothing was copied, since the copy would replace them. Choose another source, or rename them in {source}.',
                  { source: title ?? '' }
                )}
              </Alert>
            )}
            {failed && (
              <Alert color="red" title={t('No copy')}>
                {failed}
              </Alert>
            )}
            <Group justify="flex-end">
              <Button variant="default" onClick={onCancel} disabled={busy}>
                {t('Cancel')}
              </Button>
              <Button
                ref={copyRef}
                loading={busy}
                disabled={planned === undefined || conflicts}
                onClick={() => void copy()}
                data-testid="save-copy-confirm"
              >
                {fixed === undefined
                  ? source.untrusted
                    ? t('Trust and save a copy')
                    : t('Save a copy')
                  : source.untrusted
                    ? t('Trust and use')
                    : t('Use')}
              </Button>
            </Group>
          </>
        )}
      </Stack>
    </Modal>
  );
}
