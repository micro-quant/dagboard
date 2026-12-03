import { memo } from 'react';
import { Group } from '@mantine/core';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';

import useAppRouter from '../../core/hooks/useAppRouter.tsx';
import { ShellStart } from '../../core/layouts/main-layout/header/ShellActions.tsx';
import { useScope } from '../../core/tenant/TenantProvider.tsx';
import RunIndicator from '../components/run/RunIndicator.tsx';
import { useEditOffered } from '../edit-mode/edit-offered.ts';
import { useReadOnlyScreen } from '../edit-mode/read-only-screen.ts';
import UnsavedChanges, {
  useHasUnsavedChanges,
} from '../edit-mode/UnsavedChanges.tsx';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import { DagboardCrumbs } from './bar/DagboardCrumbs.tsx';
import { EditStrip } from './bar/EditStrip.tsx';
import { fullScreenButton } from './bar/full-screen.ts';
import { ToolbarActions } from './bar/ToolbarActions.tsx';
import { useEditGraph } from './bar/useEditGraph.ts';
import { useToolbarWidth } from './bar/useToolbarWidth.ts';
import { useFullView } from './useFullView.ts';
import { useIsToolbarShown } from './useIsToolbarShown.ts';
import { useViewSwitch } from './view-switch.ts';

/**
 * The dagboard's toolbar, at the top of its page when the edition's shell asks for it:
 * "Your dagboards / <name>", linking home, with the dagboard's star once it's saved, the
 * unsaved changes with Save and Discard once there are some, the run status, then Edit, a
 * toggle that makes the dagboard editable in place,
 * and the graph too while it shows, Graph, a toggle that shows the graph above the
 * dagboard, split, where the graph's own control expands it, Share, whose dialog gives the link that opens the dagboard from where it
 * lives, where the backend can say where that is, and, in its PDF tab, prints the
 * dagboard as the screen shows it, opens the report and its print dialog, or opens
 * the report's layout to edit, the one way to the report, and
 * Full screen, which gives the full view, where the graph shows the bricks' slots. Then
 * ⋯, the dagboard's own menu, and, on a page whose navbar takes the header's place, the
 * header's assistant, which ends it, and in the full view the header's menu button, which
 * starts it. The main menu isn't there: the left drawer is the one menu.
 * It's the page's top bar, in the header's place: Edit and Graph show their icons and their
 * labels, their icons only under 768 px, Share, Full screen and ⋯ their icons only, each
 * with its label as its tooltip and its name, the name is editable while Edit is on, and under
 * 600 px Full screen goes into ⋯.
 *
 * A phone's screen, where the dagboard is only read, has no toolbar: the header above, with the
 * menu, the inputs' button and the assistant, is the page's bar there. Edit mode that was on when
 * the window narrowed keeps it, with Edit to turn it off, as do the unsaved changes it left, with
 * their Save and Discard, so no change is lost.
 *
 * Its parts are in bar/ beside it: the breadcrumb (DagboardCrumbs.tsx) with the name's field
 * (DagboardName.tsx), the buttons (ToolbarActions.tsx) with ⋯ (MoreMenu.tsx), the strip that
 * takes its place on a page without it (EditStrip.tsx), Edit's and Graph's state and presses
 * (useEditGraph.ts) and the widths it narrows at (useToolbarWidth.ts).
 */
function DagboardToolbar({ name }: { name: string }) {
  // ** global state ** //
  const isShown = useIsToolbarShown();
  const { fullView, toggleFullView } = useFullView(isShown);
  const scope = useScope();
  const { push } = useAppRouter();
  const { isEditing, isGraphOn, pressEdit, pressGraph } = useEditGraph(isShown);
  const dashboardId = useDagboardContext((s) => s.dashboard.id);
  // A dagboard from outside saves nothing until it's trusted
  const locked = useDagboardContext((s) => s.locked);
  const { narrow, compact, measured } = useToolbarWidth();
  const pending = useViewSwitch((s) => s.pending);
  const editOffered = useEditOffered();
  const readOnlyScreen = useReadOnlyScreen();
  const hasUnsavedChanges = useHasUnsavedChanges();

  // ** local vars ** //
  const home = scope.links.home(scope.rootOrg);
  const fullScreen = fullScreenButton(fullView);
  // Kept in the workspace, so it can be copied
  const saved = dashboardId !== NEW_PAGE_ID && !locked;
  // A pending press shows as made
  const editingShown = pending?.editing ?? isEditing;
  const graphOnShown = pending?.graphOn ?? isGraphOn;

  if (isShown && readOnlyScreen && !hasUnsavedChanges) {
    return null;
  }
  if (!isShown) {
    return (
      <EditStrip
        isEditing={editingShown}
        isGraphOn={graphOnShown}
        busy={pending?.button}
        narrow={narrow}
        toggleEdit={pressEdit}
        toggleGraph={pressGraph}
      />
    );
  }

  return (
    <Group
      justify="space-between"
      wrap="wrap"
      gap="xs"
      px="md"
      py={6}
      flex="0 0 auto"
      className="display-none-during-browser-print"
      style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}
      data-tour="dagboard-toolbar"
      ref={measured}
    >
      {/* As high as its 32 px chips, Unsaved changes and Building, even when neither shows, so
          the page below doesn't move as a compute starts and ends */}
      <Group wrap="nowrap" gap="md" miw={0} mih={32} flex="1 1 auto">
        {/* The header's menu button, in the full view */}
        <ShellStart />
        {/* The name with its star once it's saved */}
        <DagboardCrumbs
          home={home}
          push={push}
          name={name}
          editable={isEditing && !locked}
          saved={saved}
        />
        <UnsavedChanges narrow={narrow} />
        <RunIndicator chip compact={compact} />
      </Group>
      <ToolbarActions
        isEditing={editingShown}
        isGraphOn={graphOnShown}
        busy={pending?.button}
        editOffered={editOffered}
        narrow={narrow}
        compact={compact}
        saved={saved}
        fullScreen={fullScreen}
        toggleFullView={toggleFullView}
        pressEdit={pressEdit}
        pressGraph={pressGraph}
      />
    </Group>
  );
}

export default memo(DagboardToolbar);
