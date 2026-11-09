// The Share dialog's Link tab: the link that opens the dagboard from where it lives, which carries
// no code or data, only where to find it, so it opens nothing for someone who can't reach that
// place. The backend's storage says where that is, as the tab opens, and the tab shows the view
// for that place:
// - in a git repo's working tree, with a remote on GitHub or GitLab: GitLink;
// - in a folder without git: FolderLink, the link that names the folder as the people it's
//   shared with know it;
// - in a folder in a cloud drive: DriveLink, the link that names the folder by the drive's id
//   for it, or InAccount for the subscriber's dagboard.ai account, which has no link;
// - in a repo's branch that the workspace is kept in: RepoLink, the link to the commit the app
//   last synced, or to the branch;
// - in the browser alone: MakeShareable.
// A place the app can't read in this browser asks for access first, and a dagboard of a folder
// source the browser no longer lets the app read, as after a reload, asks for that source's
// folder again, as Settings' Sources does, not for the workspace's.
// A dagboard isn't shared as a file: what's shared comes from a place with a URI.
// The view takes the focus where a view that had it goes, as the first sync's review does once the
// user answers it, or as Allow access or Check again does once the link shows in its place.
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { Alert, Group, Loader, Stack, Text } from '@mantine/core';
import type { DagboardShare } from '@microquant/api-core';
import type { Source } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import { AllowFolder, AllowRepo, AllowSource } from './AllowAccess.tsx';
import { DriveLink, InAccount } from './DriveLink.tsx';
import { FolderLink } from './FolderLink.tsx';
import { GitLink } from './GitLink.tsx';
import { CheckAgain } from './LinkParts.tsx';
import { MakeShareable } from './MakeShareable.tsx';
import { RepoLink } from './RepoLink.tsx';
import { useAddedSource, useShareCheck } from './useShareCheck.ts';

/**
 * The Link tab for `dagboard`, kept in the workspace's place, or in a source's when `bucket` is a
 * source's. It says when the dagboard has changes the link leaves out, while `unsaved`.
 * `onClose` closes the dialog, for the views that open Share via git.
 */
export function LinkTab({
  dagboard,
  bucket,
  unsaved,
  onClose,
}: {
  dagboard: string;
  bucket?: string;
  unsaved: boolean;
  onClose: () => void;
}) {
  const source = useAddedSource(bucket);
  const { checked, checking, recheck } = useShareCheck(dagboard, bucket);
  const view = useRef<HTMLDivElement>(null);
  useFocusFollowsView(view);
  const again = <CheckAgain checking={checking} onClick={recheck} />;

  if (checked === undefined) {
    return (
      <Group gap="xs" data-testid="share-checking">
        <Loader size="xs" />
        <Text size="sm">
          {t('Checking where {name} is kept…', { name: dagboard })}
        </Text>
      </Group>
    );
  }
  if ('failed' in checked) {
    return (
      <Stack ref={view} align="flex-start" tabIndex={-1} data-testid="share-failed">
        <Alert color="red" title={t('Check failed')} w="100%">
          <Text size="sm">
            {t("Couldn't tell where {name} is kept: {error}", {
              name: dagboard,
              error: checked.failed,
            })}
          </Text>
        </Alert>
        {again}
      </Stack>
    );
  }

  const { share } = checked;
  return (
    <Stack
      ref={view}
      gap="md"
      tabIndex={-1}
      data-testid={`share-${share.where}`}
    >
      {unsaved && (
        <Text size="sm" c="orange" data-testid="share-unsaved-changes">
          {t(
            '{name} has unsaved changes. The link leaves them out until you save.',
            { name: dagboard }
          )}
        </Text>
      )}
      <PlaceView
        share={share}
        source={source}
        dagboard={dagboard}
        again={again}
        recheck={recheck}
        onClose={onClose}
        view={view}
      />
    </Stack>
  );
}

/**
 * Gives the focus to `view` where the control that had it in the view went as the view changed,
 * as Allow access, Sign in, Use token or Check again goes once the link shows in its place: the
 * focus would fall to the page, where a screen reader loses its place and the next Tab starts
 * again from the dialog's first control. A focus the user moved out of the view stays there.
 */
function useFocusFollowsView(view: RefObject<HTMLElement | null>) {
  // The control in the view that had the focus last, while the focus is in the view
  const last = useRef<HTMLElement | null>(null);
  // On the document, since the dialog's portal mounts the view after the tab's first effects
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      last.current =
        target instanceof HTMLElement && view.current?.contains(target)
          ? target
          : null;
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, [view]);
  // After every render, as the view's controls come and go with each answer of the check
  useEffect(() => {
    const focused = document.activeElement;
    if (
      last.current !== null &&
      !last.current.isConnected &&
      (focused === null || focused === document.body)
    ) {
      last.current = null;
      view.current?.focus({ preventScroll: true });
    }
  });
}

/**
 * The view for where the dagboard lives: the way to make it shareable, the access to allow first,
 * what to save first, or its link. `again` checks again, as `recheck` does. `view` is the tab's,
 * which stays as the view in it changes.
 */
function PlaceView({
  share,
  source,
  dagboard,
  again,
  recheck,
  onClose,
  view,
}: {
  share: DagboardShare;
  /** The source the user added that keeps the dagboard, if it's in one */
  source?: Source;
  dagboard: string;
  again: ReactNode;
  recheck: () => void;
  onClose: () => void;
  view: RefObject<HTMLDivElement | null>;
}) {
  if (share.where === 'browser') {
    return (
      <MakeShareable
        dagboard={dagboard}
        onShared={recheck}
        onClose={onClose}
        leaveTo={view}
      />
    );
  }
  if (
    (share.where === 'folder' || share.where === 'drive') &&
    share.access !== 'granted'
  ) {
    return source ? (
      <AllowSource source={source} folder={share.folder} onAllowed={recheck} />
    ) : (
      <AllowFolder folder={share.folder} onAllowed={recheck} />
    );
  }
  if (share.where === 'repo' && share.access !== 'granted') {
    return <AllowRepo share={share} onAllowed={recheck} />;
  }
  if (share.saved === false) {
    return (
      <Stack align="flex-start">
        <Text size="sm">
          {share.where === 'repo'
            ? t(
                "The repo {repo} doesn't have {name} yet. Save it, then check again once it syncs.",
                { repo: share.repo.path, name: dagboard }
              )
            : t(
                "The folder {folder} doesn't have {name} yet. Save it, then check again.",
                { folder: share.folder, name: dagboard }
              )}
        </Text>
        {again}
      </Stack>
    );
  }
  switch (share.where) {
    case 'repo':
      return <RepoLink share={share} dagboard={dagboard} again={again} />;
    case 'folder':
      return (
        <FolderLink folder={share.folder} dagboard={dagboard} onClose={onClose} />
      );
    case 'drive':
      return share.drive === 'dagboard' ? (
        <InAccount folder={share.folder} dagboard={dagboard} onClose={onClose} />
      ) : (
        <DriveLink share={{ ...share, drive: share.drive }} dagboard={dagboard} />
      );
    case 'git':
      return (
        <GitLink
          share={share}
          dagboard={dagboard}
          again={again}
          onClose={onClose}
        />
      );
  }
}
