import { t } from '@microquant/model/core/i18n/locale';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Box, Flex } from '@mantine/core';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';

import { useProvideAssistantPage } from '../core/ai-assistant/store/useAssistantPageStore.ts';
import { useClosingDialogsOnLeaving } from '../core/hooks/useAppRouter.tsx';
import { ChangedSourceBanner } from '../core/bundles/untrusted/UntrustedBanner.tsx';
import { useDagboardSource } from '../core/bundles/untrusted/useDagboardSource.ts';
import {
  openingGraphShown,
  useInitializedLayoutStore,
} from '../core/hooks/useLayoutStore.ts';
import { useShellSlotsIfAny } from '../core/layouts/main-layout/ShellSlots.tsx';
import { RendererLogger } from '../core/logging/utils/logger.ts';
import { LibrariesBanner } from '../core/sources/LibrariesBanner.tsx';
import { FocusChecksOwner } from '../core/utils/menu-focus.ts';
import {
  LibraryNoteBanner,
  useLibraryNote,
} from '../core/sources/LibraryNoteBanner.tsx';
import {
  NeededLibrariesBanner,
  useNeededLibraries,
} from '../core/sources/NeededLibrariesBanner.tsx';
import { ReadOnlySourceBanner } from '../core/sources/ReadOnlySourceBanner.tsx';
import {
  mayAllowAgain,
  sourceOfBucket,
  useWorkspaceSources,
} from '../core/sources/workspace-sources.ts';
import { DagboardChangedElsewhere } from './components/DagboardChangedElsewhere.tsx';
import DagboardTips from './components/DagboardTips.tsx';
import FirstAppTutorial from './components/FirstAppTutorial.tsx';
import RootDashboardResizableLayout from './components/layouts/RootDashboardResizableLayout.tsx';
import SubdagboardLayout from './components/layouts/subdagboard-layout/SubdagboardLayout.tsx';
import RootDashboard from './components/RootDashboard.tsx';
import { RunStatus } from './components/run/RunStatus.tsx';
import CanvasAdd from './edit-mode/CanvasAdd.tsx';
import { newDagboardEditMode, useEditOffered } from './edit-mode/edit-offered.ts';
import EditSession, { ViewOnlySaveKey } from './edit-mode/EditSession.tsx';
import { useFirstBrickStore } from './edit-mode/FirstBrickCallout.tsx';
import FunctionTab from './edit-mode/FunctionTab.tsx';
import GraphSplit from './graph/GraphSplit.tsx';
import { forgetNewLayouts } from './graph/layout-storage.ts';
import { useDashboard, type LoadedDagboard } from './hooks/useDashboard.ts';
import { useDashboardSnapshot } from './hooks/useDashboardSnapshot.ts';
import { takeNewDagboardStart, useNewDagboardStart } from './new-dagboard.ts';
import DagboardProvider, {
  useDagboardContext,
} from './providers/DagboardProvider/DagboardProvider.tsx';
import { ViewOnlyContext } from './providers/ViewOnlyContext.ts';
import { WidgetCrashStatus } from './widgets/WidgetCrashStatus.tsx';
import { DagboardShare } from './toolbar/DagboardShare.tsx';
import DagboardToolbar from './toolbar/DagboardToolbar.tsx';

/** Where the dagboard is stored, which the edition's route reads from its URL. */
interface DashboardPageProps {
  org: string;
  bucket: string;
  dashboardId: string;
}

function DashboardPage({
  org,
  bucket,
  dashboardId,
  viewOnly = false,
}: DashboardPageProps & {
  /** Only shows the dagboard, with no right-click menu, so nothing leads to editing it */
  viewOnly?: boolean;
}) {
  RendererLogger().info('DashboardPage');

  // ** global state ** //
  const forgetCallout = useFirstBrickStore((state) => state.forget);
  const { dagboardToolbar = false } = useShellSlotsIfAny();

  // ** local vars ** //
  const name = dashboardId == NEW_PAGE_ID ? t('Untitled Dagboard') : dashboardId;
  // As the viewer last left Graph, where the toolbar has it, but a new dagboard opens in Layout
  //
  const graphShown = useMemo(
    () =>
      dagboardToolbar &&
      !viewOnly &&
      dashboardId != NEW_PAGE_ID &&
      openingGraphShown(),
    [dagboardToolbar, viewOnly, dashboardId]
  );

  // A new dagboard opens in edit mode, where the screen has one, read as it opens: a window that
  // narrows later keeps edit mode on, and one that widens offers Edit
  const editMode = useMemo(
    () => (dashboardId == NEW_PAGE_ID ? newDagboardEditMode() : undefined),
    [dashboardId]
  );

  // ** effects ** //
  useInitializedLayoutStore(
    {
      pageTitle: name,
      spotlightSearchType: 'dashboards',
      dashboardEditMode: editMode,
      dashboardGraphShown: graphShown,
      // Compact, as every dagboard opens
      dashboardFullView: false,
    },
    [
      'pageTitle',
      'dashboardEditMode',
      'dashboardGraphShown',
      'dashboardFullView',
    ]
  );

  // A new dagboard is a new one each time it opens, with the callout on its + again, and
  // with no graph layout
  useEffect(
    () =>
      dashboardId == NEW_PAGE_ID
        ? () => {
            forgetCallout(NEW_PAGE_ID);
            forgetNewLayouts();
          }
        : undefined,
    [dashboardId, forgetCallout]
  );

  // Its dialogs, such as a brick's editor, close as the dagboard's page goes
  useClosingDialogsOnLeaving();

  // The dagboard the assistant's questions are about, once it's saved
  useProvideAssistantPage(
    dashboardId == NEW_PAGE_ID
      ? undefined
      : { kind: 'dagboard', path: `${bucket}/${dashboardId}`, title: name }
  );

  // The focus checks of the controls that go with what they remove, as a widget's ⋯ goes with
  // the widget, end with the page
  return (
    <FocusChecksOwner>
      <DagboardProviderWrap
        org={org}
        bucket={bucket}
        dashboardId={dashboardId}
        viewOnly={viewOnly}
        name={name}
      />
    </FocusChecksOwner>
  );
}

/**
 * The dagboard's page in its provider: its toolbar, then the dagboard, the graph, or both split,
 * as the toolbar's Graph picks, the graph editable while Edit is on too, with the
 * banner given above them. Its Share dialog is the page's, which the toolbar's Share and the
 * right-click menu's Share… open.
 * There's no edit bar: while Edit is on, the dagboard is editable in place, with a + at its
 * bottom right, or the graph's while the graph shows alone, and the Logic Bricks' ƒx tab,
 * and the toolbar has its unsaved changes.
 */
export function DagboardLayout({
  name,
  viewOnly,
  banner,
}: {
  name: string;
  viewOnly: boolean;
  banner?: ReactNode;
}) {
  // The first-app tutorial builds a dagboard in edit mode, which a phone's screen doesn't have
  const editOffered = useEditOffered();
  return (
    <WidgetCrashStatus>
      <DagboardTips viewOnly={viewOnly} />
      <RunStatus />
      <FirstAppTutorial viewOnly={viewOnly || !editOffered} />
      <NewDagboardStart />
      {viewOnly ? <ViewOnlySaveKey /> : <EditSession />}
      {!viewOnly && <DagboardShare name={name} />}
      <Flex direction="column" h="100%" w="100%">
        <DagboardToolbar name={name} />
        {banner}
        <GraphSplit>
          <Box h="100%" style={{ overflowY: 'auto' }}>
            <SubdagboardLayout>
              <RootDashboardResizableLayout>
                <RootDashboard />
              </RootDashboardResizableLayout>
            </SubdagboardLayout>
          </Box>
          <CanvasAdd />
        </GraphSplit>
        <FunctionTab />
      </Flex>
    </WidgetCrashStatus>
  );
}

/**
 * A blank new dagboard, as Make's Dagboard asks for one, on the new dagboard's own page, which the
 * navigation keeps: the draft the user agreed to discard goes, with its graph layout, and the
 * callout on the + shows again.
 */
function NewDagboardStart() {
  const id = useDagboardContext((s) => s.dashboard.id);
  const changed = useDagboardContext((s) => s.changeCount > 0);
  const discardChanges = useDagboardContext((s) => s.discardChanges);
  const forgetCallout = useFirstBrickStore((state) => state.forget);
  const asked = useNewDagboardStart((s) => s.asked);

  useEffect(() => {
    if (!asked || id !== NEW_PAGE_ID || !takeNewDagboardStart()) return;
    if (changed) {
      discardChanges();
      forgetCallout(NEW_PAGE_ID);
      forgetNewLayouts();
    }
  }, [asked, id, changed, discardChanges, forgetCallout]);
  return null;
}

// No node hidden, as one array, so that the page rendering again, as when the stored dagboard
// changes under unsaved changes, keeps the dagboard's store
const NO_HIDDEN_NODES: number[] = [];

// A dagboard from outside whose bricks another import has changed since the user trusted it runs
// nothing, and only shows it, until the user trusts it again.
//
// A dagboard of a source the app may not write to, where the backend has sources side by side,
// only shows it, and computes, with a banner that saves a copy to a source it may write to.
//
// One built with an older default library than the app's says so in a banner of its own, once
// the backend answers.
//
// One that pins git libraries the user hasn't trusted only shows them too, with a banner that
// names them for the user to vet, until the user trusts them all.
//
// The page shows the dagboard as it was read until the stored one changes, as the assistant, a
// sync or another tab saves it, and then follows it unless that drops unsaved changes.
function DagboardProviderWrap({
  org: dashboardOrg,
  bucket,
  dashboardId,
  viewOnly,
  name,
}: DashboardPageProps & { viewOnly: boolean; name: string }) {
  const { data: loaded } = useDashboard(dashboardOrg, bucket, dashboardId);
  // The stored dagboard the page shows, which follows the one read once DagboardChangedElsewhere
  // says it may. Another dagboard starts from the one read.
  const key = `${dashboardOrg}/${bucket}/${dashboardId}`;
  const [pinned, setPinned] = useState<{
    key: string;
    shown: LoadedDagboard;
    followed: boolean;
  }>();
  if (loaded !== undefined && pinned?.key !== key) {
    setPinned({ key, shown: loaded, followed: false });
  }
  const current = pinned?.key === key ? pinned : undefined;
  const shown = current?.shown ?? loaded;
  const { dashboard, searchMetadata, version } = shown ?? {};
  const follow = useCallback(
    (next: LoadedDagboard) => setPinned({ key, shown: next, followed: true }),
    [key]
  );
  // The single-user edition's backend keeps snapshots, which the first compute shows at once
  const { data: snapshot, isLoading: readsSnapshot } = useDashboardSnapshot(
    dashboardOrg,
    bucket,
    dashboardId
  );
  // Read before the dagboard computes, which a locked one doesn't
  const { data: source, isLoading: readsSource } = useDagboardSource(
    dashboardOrg,
    bucket,
    dashboardId
  );
  const { data: listed, isLoading: readsSources } = useWorkspaceSources();
  const { data: libraryNote } = useLibraryNote({
    org: dashboardOrg,
    bucket,
    id: dashboardId,
  });
  const { data: needed = [], isLoading: readsNeeded } = useNeededLibraries({
    org: dashboardOrg,
    bucket,
    id: dashboardId,
  });
  if (readsSnapshot || readsSource || readsSources || readsNeeded) {
    return null;
  }
  const locked =
    source != null &&
    (source.changed.length > 0 || (source.changedWidgets?.length ?? 0) > 0);
  const readOnlySource =
    dashboardId === NEW_PAGE_ID
      ? undefined
      : sourceOfBucket(bucket, listed?.sources);
  // A folder the browser no longer lets the app write to, as after a reload, isn't: its save says
  // to allow it again, which Settings' Sources does with a click
  const readOnly =
    readOnlySource !== undefined &&
    !readOnlySource.status.writable &&
    !mayAllowAgain(readOnlySource);
  const waits = needed.length > 0;

  return (
    <ViewOnlyContext.Provider value={viewOnly || locked || readOnly || waits}>
      <DagboardProvider
        org={dashboardOrg}
        bucket={bucket}
        dashboardId={dashboardId}
        dashboard={dashboard!}
        searchMetadata={searchMetadata}
        isRootDagboard
        isSubdagboard={false}
        hiddenNodeIds={NO_HIDDEN_NODES}
        // A dagboard that changed under the page has no snapshot of its own yet
        snapshot={current?.followed ? null : snapshot}
        locked={locked}
        version={version}
      >
        <DagboardLayout
          name={name}
          viewOnly={viewOnly || locked || readOnly || waits}
          banner={
            <>
              <DagboardChangedElsewhere
                shown={shown}
                loaded={loaded}
                onFollow={follow}
              />
              {locked ? (
                <ChangedSourceBanner
                  source={source}
                  dagboard={dashboard!}
                  description={searchMetadata?.singleValue?.description}
                />
              ) : readOnly ? (
                <ReadOnlySourceBanner
                  source={readOnlySource}
                  org={dashboardOrg}
                  copied={{ kind: 'dagboard', id: dashboardId }}
                />
              ) : undefined}
              {waits && (
                <NeededLibrariesBanner
                  dagboard={dashboardId}
                  libraries={needed}
                />
              )}
              {libraryNote && (
                <LibraryNoteBanner dagboard={dashboardId} note={libraryNote} />
              )}
              <LibrariesBanner />
            </>
          }
        />
      </DagboardProvider>
    </ViewOnlyContext.Provider>
  );
}

export default memo(DashboardPage);
