import { t } from '@microquant/model/core/i18n/locale';
import { modals } from '@mantine/modals';
import { Code, statusOfRejection } from '@microquant/api-core';
import { BROWSER_NAMESPACE } from '@microquant/contracts/sources';
import { notifyError } from '@microquant/ui-kit/core/utils/notification-utils.tsx';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import { useQueryClient } from '@tanstack/react-query';

import { useBackend } from '../../../core/backend/BackendProvider.tsx';
import useAppRouter from '../../../core/hooks/useAppRouter.tsx';
import useLayoutStore from '../../../core/hooks/useLayoutStore.ts';
import {
  crossSourceOf,
  CrossSourceFix,
} from '../../../core/sources/CrossSourceFix.tsx';
import { listingOrg } from '../../../core/tenant/scope.ts';
import { useUserSettingsMutations } from '../../../core/user-settings/index.ts';
import { useScope } from '../../../core/tenant/TenantProvider.tsx';
import {
  dagboardKey,
  useFirstAppStore,
} from '../../../core/tips/useFirstAppStore.ts';
import { carryLayout, forgetLayout } from '../../graph/layout-storage.ts';
import { allDashboardSearchMetadataQueryOptions } from '../../hooks/useAllDashboardSearchMetadata.ts';
import { forgetDagboard } from '../../hooks/useDashboardDeleter.ts';
import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import { isOwnBrick } from '../node/function/Selection.tsx';
import { hasDagboard, notifySaveFailure } from './save-dashboard-utils.ts';
import { SaveDashboardForm } from './SaveDashboardForm.tsx';
import { useLastingFocusChecks } from '../../../core/utils/menu-focus.ts';
import { keepFocusInToolbar } from './toolbar-focus.ts';

export const SAVE_DASHBOARD_MODAL_ID = 'save-dashboard-modal';

/** The fix dialog for a save refused because the dagboard uses another source's bricks. */
const CROSS_SOURCE_MODAL_ID = 'cross-source-modal';

/** What a save keeps: the dagboard's name, where, and its description, icon and tags. */
type Saved = {
  id: string;
  org: string;
  bucket: string;
  description: string;
  icon: string;
  tags: string[];
};

/**
 * Opens the dialog that saves the dagboard, with its name, description, icon and tags, as the
 * unsaved changes' Save and Ctrl/⌘+S do, and leaves edit mode once it's saved. A dagboard
 * from outside saves nothing until the user trusts it, so it opens nothing.
 * `copy`: the toolbar's Duplicate dagboard, whose dialog saves the dagboard as it is now
 * under another name, and opens the copy, leaving the dagboard as it was saved. `name`: the name
 * the dialog starts with, as typed in the toolbar's breadcrumb, else the dagboard's.
 * Where the backend has sources side by side, the dagboard is saved in its own source, and
 * a save the backend refuses because it uses another plain-file source's bricks says what to do:
 * copy their code by hand, since the app copies no brick between sources, or move the
 * dagboard to theirs.
 * A save that makes a new dagboard, as Save on a new one, Duplicate and a rename do, asks first
 * where the place has a dagboard with its name, and replaces it only once the user chooses to.
 * One saved there meanwhile isn't replaced either: the save says so.
 * The dialog stays open while it saves, which waits for the bricks still running, so that nothing
 * is changed meanwhile that the save would leave out, and a copy opens as the dialog closes.
 */
export const useSaveDashboard = ({
  copy = false,
  name,
}: { copy?: boolean; name?: string } = {}) => {
  const dashboardId = useDagboardContext((s) => s.dashboard.id);
  const org = useDagboardContext((s) => s.dashboard.org);
  const bucket = useDagboardContext((s) => s.dashboard.bucket);
  const saveDashboard = useDagboardContext((s) => s.saveDashboard);
  const locked = useDagboardContext((s) => s.locked);
  const keepFocus = useLastingFocusChecks();
  const description = useDagboardContext((s) => s.dashboard.description);
  const icon = useDagboardContext((s) => s.dashboard.icon);
  const tags = useDagboardContext((s) => s.dashboard.tags);
  const nodesById = useDagboardContext((s) => s.nodesById);
  const setDashboardEditMode = useLayoutStore(
    (state) => state.setDashboardEditMode
  );
  const { push } = useAppRouter();
  const scope = useScope();
  const { workspaceSources, dagboardRepository } = useBackend();
  const queryClient = useQueryClient();
  const { moveFavoriteDashboard, setResultsCommitted } =
    useUserSettingsMutations();

  const save = (saved: Saved, replace = false): Promise<void> =>
    saveDashboard(
      saved.id,
      {
        description: saved.description,
        icon: saved.icon,
        tags: saved.tags,
        bucket: saved.bucket,
        org: saved.org,
      },
      { replace }
    ).then(() => {
      // The saved dagboard keeps the graph's layout, saved as new or under another name, and
      // none of the one it replaced
      carryLayout(
        { org, bucket, id: dashboardId },
        { org: saved.org, bucket: saved.bucket, id: saved.id },
        scope.privateBucket
      );
      setDashboardEditMode(undefined);
      // The first-app tutorial follows its dagboard to where it's saved
      useFirstAppStore
        .getState()
        .saved(
          dagboardKey(org, bucket, dashboardId),
          dagboardKey(saved.org, saved.bucket, saved.id)
        );
      if (
        saved.id != dashboardId ||
        bucket != saved.bucket ||
        saved.org != org
      ) {
        // A new dagboard's first save takes the place of its page, so Back doesn't open a blank one
        push(`${scope.links.dashboard(saved.org, saved.bucket, saved.id)}?f`, {
          replace: dashboardId === NEW_PAGE_ID,
        });
      }
    });

  // Moves the dagboard to another source, as it is now: saved there, under the same name, which
  // that source mustn't have yet, and then deleted where it was saved, unless it's a copy
  const move = async (saved: Saved, namespace: string) => {
    const to =
      namespace === BROWSER_NAMESPACE ? scope.privateBucket : namespace;
    if (
      await hasDagboard(dagboardRepository, {
        org: saved.org,
        bucket: to,
        id: saved.id,
      })
    ) {
      notifyError(
        t("The dagboard didn't move"),
        t('That source has a dagboard called {name} already.', { name: saved.id })
      );
      return;
    }
    await save({ ...saved, bucket: to });
    if (!copy && saved.id === dashboardId && bucket !== to) {
      await dagboardRepository.delete({ org, bucket, id: dashboardId });
      // Nothing of it stays cached where it was, so that Back there doesn't show it as if it were
      // still stored, which a save there would store again
      forgetDagboard(
        queryClient,
        { org, bucket, id: dashboardId },
        bucket === scope.privateBucket
      );
      // Its star follows it, as its layout does
      void moveFavoriteDashboard(
        { org, bucket, id: dashboardId },
        { org: saved.org, bucket: to, id: saved.id }
      );
      forgetLayout(
        { org, bucket, id: dashboardId },
        bucket === scope.privateBucket
      );
      // Only the workspace's dagboards keep their results, by their names alone, so one that
      // leaves it stops, and a dagboard saved there later under its name keeps none
      if (bucket === scope.privateBucket) {
        void setResultsCommitted(dashboardId, false);
      }
      void queryClient.invalidateQueries({
        queryKey: ['dashboard-search-data'],
      });
    }
  };

  const failed = async (
    saved: Saved,
    error: unknown,
    nodes: typeof nodesById = nodesById
  ): Promise<void> => {
    // A dagboard with its name was saved there since the dialog asked
    if ((await statusOfRejection(error))?.code === Code.ALREADY_EXISTS) {
      notifyError(
        t("Couldn't save the dagboard"),
        t('A dagboard called {name} exists already.', { name: saved.id })
      );
      return;
    }
    const refused = await crossSourceOf(error);
    if (refused === undefined) {
      return notifySaveFailure(error);
    }
    const usesOwn = Object.values(nodes).some(
      (node) =>
        node.type === 'function' &&
        isOwnBrick(node.functionId, saved.bucket, scope)
    );
    modals.open({
      modalId: CROSS_SOURCE_MODAL_ID,
      title: t("{name} uses another source's Logic Bricks", { name: saved.id }),
      size: 'lg',
      closeOnClickOutside: false,
      children: (
        <CrossSourceFix
          name={saved.id}
          refused={refused}
          usesOwn={usesOwn}
          onMove={(namespace) => {
            modals.close(CROSS_SOURCE_MODAL_ID);
            move(saved, namespace).catch((again) =>
              failed(saved, again, nodes)
            );
          }}
          onCancel={() => modals.close(CROSS_SOURCE_MODAL_ID)}
        />
      ),
    });
  };

  return () => {
    if (locked) {
      return;
    }
    // The tags of the workspace's dagboards, as the list has them, which the Tags field offers, so
    // that a tag is picked with the spelling it has
    const knownTags = (
      queryClient.getQueryData(
        allDashboardSearchMetadataQueryOptions(
          dagboardRepository,
          listingOrg(scope)
        ).queryKey
      ) ?? []
    ).flatMap((d) => d.tags);
    // Whether the dialog has saved the dagboard, whose changes may take the control that opened it
    let hasSaved = false;
    modals.open({
      title: copy ? t('Duplicate dagboard') : t('Save dagboard'),
      size: 'lg',
      modalId: SAVE_DASHBOARD_MODAL_ID,
      closeOnClickOutside: false,
      // The focus falls to the page only as the dialog goes, once its closing transition has ended,
      // which on a busy page can be more than a second after the save. The toolbar's check, which
      // gives a fallen focus to Edit for a second, starts then, so it can't end before the focus
      // falls.
      onExitTransitionEnd: () => {
        if (hasSaved) keepFocus(keepFocusInToolbar);
      },
      children: (
        <SaveDashboardForm
          dashboardId={dashboardId}
          org={org}
          bucket={bucket}
          description={description}
          icon={icon}
          tags={tags}
          nodesById={nodesById}
          copy={copy}
          name={name}
          knownTags={knownTags}
          inPlace={workspaceSources !== undefined}
          exists={(org, bucket, id) =>
            hasDagboard(dagboardRepository, { org, bucket, id })
          }
          onSave={(
            newDashboardId,
            newOrg,
            newBucket,
            description,
            icon,
            tags,
            replace
          ) => {
            const saved = {
              id: newDashboardId,
              org: newOrg,
              bucket: newBucket,
              description,
              icon,
              tags,
            };
            // The dialog stays open, saving, until the dagboard is saved: a save waits for the
            // bricks still running, and a change made meanwhile wouldn't be in it
            return save(saved, replace).then(
              () => {
                hasSaved = true;
                modals.closeAll();
              },
              (error) => {
                modals.closeAll();
                return failed(saved, error);
              }
            );
          }}
        />
      ),
    });
  };
};
