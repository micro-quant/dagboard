// The page a link opens: a dagboard where it lives, as openLink writes its link, which
// the app opens untrusted, for a backend with sources, apart from the workspace: its
// dagboard runs in a sandbox of its own. A repo's link opens at once, since reading it
// writes nothing, and its code runs only in the sandbox, which can't reach the workspace. A
// folder's names a folder the user has too, which they choose in the folder picker, since browsers
// tell a page neither where a folder is nor let it open one unasked. A cloud drive's names a folder
// there by the drive's id for it, which opens at once once the user signed in to the drive:
// the first time, the page asks them to sign in, which only a click opens, and, in a drive with a
// picker of its own, as Google Drive's, to choose the folder there, which lets the app read it.
// The page reports inline and shows no Iconify icon.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Alert,
  Button,
  Center,
  Group,
  Loader,
  Stack,
  Text,
} from '@mantine/core';
import type { SourceDrive, SourceRead } from '@microquant/api-core';
import {
  LINK_DRIVES,
  readOpenLink,
  type OpenTarget,
} from '@microquant/contracts/bundles';
import { t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../../backend/BackendProvider.tsx';
import { rejectionMessage } from '../../backend/errors.ts';
import { usePageTitle } from '../../overlays/DocumentTitleSyncronizer.tsx';
import { useScope } from '../../tenant/TenantProvider.tsx';
import {
  driveNeed,
  DriveNeedButton,
  linkDrive,
  type DriveNeed,
} from './drives.tsx';
import { DRIVE_NAMES, openSource } from './sources.ts';

type State =
  | { state: 'reading'; what: string }
  | { state: 'waiting' }
  | { state: 'need'; need: DriveNeed }
  | { state: 'failed'; what: string; message: string };

/**
 * The page of the link whose query string is `search`, which goes to the preview of what it
 * opens, or home with the trust dialog open when it opens no dagboard, through `go`, which
 * replaces the page in the history, so Back doesn't open it again.
 */
export function OpenLinkPage({
  search,
  go,
}: {
  search: string;
  go: (path: string) => void;
}) {
  const { bundles, sources } = useBackend();
  const scope = useScope();
  const target = readOpenLink(search);
  const drive =
    target?.source.kind === 'drive' && sources?.readDrive
      ? linkDrive(sources.drives, target.source.provider)
      : undefined;
  const [state, setState] = useState<State>(
    target?.source.kind === 'git'
      ? { state: 'reading', what: repoName(target) }
      : drive
        ? { state: 'reading', what: driveName(drive) }
        : { state: 'waiting' }
  );
  const started = useRef<string>(undefined);

  const open = async (
    what: string,
    reading: () => Promise<SourceRead | undefined>,
    from?: SourceDrive
  ) => {
    setState({ state: 'reading', what });
    try {
      const read = await reading();
      if (read === undefined) {
        setState({ state: 'waiting' });
        return;
      }
      const shown = await openSource(bundles!, read, target?.dagboard);
      go(
        shown !== undefined && scope.links.untrustedPreview
          ? scope.links.untrustedPreview(shown)
          : scope.links.home(scope.rootOrg)
      );
    } catch (error) {
      const need = from && (await driveNeed(error, from));
      setState(
        need
          ? { state: 'need', need }
          : { state: 'failed', what, message: await rejectionMessage(error) }
      );
    }
  };

  const readRepo = () => {
    if (target?.source.kind !== 'git' || !sources) return;
    const { repo, ref } = target.source;
    void open(repoName(target), () => sources.readRepo(repo, ref));
  };

  const chooseFolder = () => {
    if (sources?.pickFolder) {
      void open(t('the folder'), () => sources.pickFolder!());
    }
  };

  // The drive's folder the link names, or the one the user picked in its place
  const readDrive = (picked?: string) => {
    if (target?.source.kind !== 'drive' || !drive) return;
    const { item } = target.source;
    void open(
      driveName(drive),
      () => sources!.readDrive!(drive.id, picked ?? item),
      drive
    );
  };

  const readAgain = () => {
    if (target?.source.kind === 'git') readRepo();
    else if (target?.source.kind === 'drive') readDrive();
    else chooseFolder();
  };

  // A repo's or a drive's link opens once, as the page shows, even when React runs the effect twice
  useEffect(() => {
    if (started.current === search) return;
    started.current = search;
    if (target?.source.kind === 'drive') readDrive();
    else readRepo();
  }, [search]);

  const home = (
    <Button
      size="xs"
      variant="default"
      onClick={() => go(scope.links.home(scope.rootOrg))}
    >
      {t('Your dagboards')}
    </Button>
  );

  if (!sources || !bundles || target === undefined) {
    return (
      <Page title={t("This link doesn't open anything")} color="yellow">
        <Text size="sm">
          {t(
            "A link opens a dagboard from a public repo on GitHub or GitLab, from a folder, or from a folder in a cloud drive, apart from your workspace, where its Logic Bricks run in a sandbox that can't reach your workspace. This one names nothing the app can open."
          )}
        </Text>
        <Group gap="xs">{home}</Group>
      </Page>
    );
  }

  if (state.state === 'reading') {
    return (
      <Center mih="100%" p="xl">
        <Group gap="sm">
          <Loader size="sm" />
          <Text size="sm">{t('Reading {name}…', { name: state.what })}</Text>
        </Group>
      </Center>
    );
  }

  const { source, dagboard } = target;
  if (state.state === 'failed') {
    return (
      <Page title={t("Couldn't open {name}", { name: state.what })} color="red">
        <Text size="sm">{state.message}</Text>
        <Group gap="xs">
          <Button size="xs" onClick={readAgain}>
            {t('Try again')}
          </Button>
          {home}
        </Group>
      </Page>
    );
  }

  switch (source.kind) {
    case 'folder':
      return (
        <Page
          title={t('Open the folder {folder}', { folder: source.folder })}
          color="blue"
        >
          <Text size="sm">
            {dagboard === undefined
              ? t(
                  "This link opens the dagboards from the folder {folder}, which you have on this device too, such as a shared or synced folder. Choose it, since browsers don't tell the app where it is.",
                  { folder: source.folder }
                )
              : t(
                  "This link opens {dagboard} from the folder {folder}, which you have on this device too, such as a shared or synced folder. Choose it, since browsers don't tell the app where it is.",
                  { dagboard, folder: source.folder }
                )}{' '}
            {apart(dagboard, true)}
          </Text>
          {sources.pickFolder ? (
            <Group gap="xs">
              <Button size="xs" onClick={chooseFolder}>
                {t('Choose the folder…')}
              </Button>
              {home}
            </Group>
          ) : (
            <>
              <Text size="sm">
                {t(
                  "This browser can't open a folder on the device: Chrome and Edge on a computer can. Open this link there, or ask whoever shared it for a link to a repo on GitHub or GitLab."
                )}
              </Text>
              <Group gap="xs">{home}</Group>
            </>
          )}
        </Page>
      );
    case 'drive': {
      const name = DRIVE_NAMES[LINK_DRIVES[source.provider]];
      if (!drive) {
        return (
          <Page title={t("This app doesn't open {drive}", { drive: name })} color="yellow">
            <Text size="sm">
              {t(
                "This link opens a dagboard kept in {drive}, which this app doesn't offer. Ask whoever shared it for a link to a repo on GitHub or GitLab.",
                { drive: name }
              )}
            </Text>
            <Group gap="xs">{home}</Group>
          </Page>
        );
      }
      // The user signs in, or picks the folder, the first time, and then it opens
      const need = state.state === 'need' ? state.need : 'signIn';
      return (
        <Page title={t('Open from {drive}', { drive: name })} color="blue">
          <Text size="sm">
            {dagboard === undefined
              ? t(
                  'This link opens the dagboards from a folder in {drive}, shared with you there.',
                  { drive: name }
                )
              : t(
                  'This link opens {dagboard} from a folder in {drive}, shared with you there.',
                  { dagboard, drive: name }
                )}{' '}
            {need === 'signIn'
              ? t(
                  'Sign in to {drive}, which the app reads it with, and writes nothing to it.',
                  { drive: name }
                )
              : t(
                  '{drive} lets the app read a folder shared with you once you choose it there.',
                  { drive: name }
                )}{' '}
            {apart(dagboard, true)}
          </Text>
          <DriveNeedButton
            drive={drive}
            need={need}
            item={source.item}
            then={(picked) => readDrive(picked?.id)}
          />
          <Group gap="xs">{home}</Group>
        </Page>
      );
    }
    case 'git':
      // The read failed, then the user went back, or it starts at once
      return (
        <Page title={t('Open {name}', { name: repoName(target) })} color="blue">
          <Text size="sm">{apart(dagboard, false)}</Text>
          <Group gap="xs">
            <Button size="xs" onClick={readRepo}>
              {t('Open it')}
            </Button>
            {home}
          </Group>
        </Page>
      );
  }
}

// Where the link's dagboards open, and, when they're read from a folder, that nothing is kept yet
function apart(dagboard: string | undefined, kept: boolean): string {
  if (dagboard === undefined) {
    return kept
      ? t(
          "Its dagboards open apart from your workspace, where its Logic Bricks run in a sandbox that can't reach your workspace, and nothing of it is kept until you trust its author."
        )
      : t(
          "Its dagboards open apart from your workspace, where its Logic Bricks run in a sandbox that can't reach your workspace."
        );
  }
  return kept
    ? t(
        "{dagboard} opens apart from your workspace, where its Logic Bricks run in a sandbox that can't reach your workspace, and nothing of it is kept until you trust its author.",
        { dagboard }
      )
    : t(
        "{dagboard} opens apart from your workspace, where its Logic Bricks run in a sandbox that can't reach your workspace.",
        { dagboard }
      );
}

// What the page reads from a drive, as it says it
const driveName = (drive: SourceDrive) =>
  t('the folder in {drive}', { drive: drive.name });

// A repo's name, at the ref its link names
function repoName({ source }: OpenTarget): string {
  if (source.kind !== 'git') return '';
  const name = `${source.repo.host}/${source.repo.path}`;
  return source.ref === undefined
    ? name
    : t('{repo} at {ref}', { repo: name, ref: source.ref });
}

function Page({
  title,
  color,
  children,
}: {
  title: string;
  color: string;
  children: ReactNode;
}) {
  // The tab says what the page asks or reports, as every page's does
  usePageTitle(title);
  return (
    <Center mih="100%" p="xl">
      <Alert
        color={color}
        title={title}
        maw={560}
        w="100%"
        data-testid="open-link"
      >
        <Stack gap="sm">{children}</Stack>
      </Alert>
    </Center>
  );
}
