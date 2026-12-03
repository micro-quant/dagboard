import { t } from '@microquant/model/core/i18n/locale';
import { Group } from '@mantine/core';
import { EDIT_ICON } from '@microquant/ui-kit/core/utils/constants.ts';

import { ShellActions } from '../../../core/layouts/main-layout/header/ShellActions.tsx';
import { openShareDialog } from '../share-dialog.ts';
import { ToolbarButton } from '../ToolbarButton.tsx';
import type { PendingSwitch } from '../view-switch.ts';
import type { FullScreenButton } from './full-screen.ts';
import { MoreMenu } from './MoreMenu.tsx';
import { preload } from './preload.ts';

/**
 * The toolbar's buttons, at its end: Edit and Graph, where `editOffered` or while edit mode is on,
 * with their labels unless `narrow`, Share, where `editOffered`,
 * Full screen, which goes into ⋯ while `compact`, ⋯, and the header's assistant, on a page whose
 * navbar takes its place.
 */
export function ToolbarActions({
  isEditing,
  isGraphOn,
  busy,
  editOffered,
  narrow,
  compact,
  saved,
  fullScreen,
  toggleFullView,
  pressEdit,
  pressGraph,
}: {
  isEditing: boolean;
  isGraphOn: boolean;
  /** The button whose press is pending */
  busy?: PendingSwitch['button'];
  /** Whether edit mode can be turned on here, which a phone's screen, where a dagboard is only read, can't */
  editOffered: boolean;
  narrow: boolean;
  compact: boolean;
  saved: boolean;
  fullScreen: FullScreenButton;
  toggleFullView: () => void;
  pressEdit: () => void;
  pressGraph: () => void;
}) {
  return (
    <Group
      wrap="nowrap"
      gap={4}
      ml="auto"
      onPointerEnter={preload}
      onFocus={preload}
    >
      {/* On a phone, only to turn off edit mode that was on before the window narrowed */}
      {(editOffered || isEditing) && (
        <ToolbarButton
          label={t('Edit')}
          icon={EDIT_ICON}
          pressed={isEditing}
          busy={busy === 'edit'}
          showLabel={!narrow}
          onClick={pressEdit}
          tourId="dagboard-toolbar-edit"
        />
      )}
      {/* A toggle, with no menu, that opens the split, or a phone's graph alone while edit mode
          is on there */}
      {(editOffered || isEditing) && (
        <ToolbarButton
          label={t('Graph')}
          icon="tabler:binary-tree"
          pressed={isGraphOn}
          busy={busy === 'graph'}
          showLabel={!narrow}
          onClick={pressGraph}
          tourId="dagboard-toolbar-graph"
        />
      )}
      {/* In both editions: its Link tab shows where the backend can say where the dagboard lives,
          as the single-user edition's can, and its PDF tab everywhere. The
          dialog is the page's (DagboardShare), as the right-click menu opens it too. Not on a
          phone's screen, where the dagboard is only read */}
      {editOffered && (
        <ToolbarButton
          label={t('Share')}
          icon="tabler:share"
          onClick={() => openShareDialog()}
          tourId="dagboard-toolbar-share"
        />
      )}
      {/* It turns to minimize in the full view, and goes into ⋯ on a narrow screen */}
      {!compact && (
        <ToolbarButton
          {...fullScreen}
          onClick={toggleFullView}
          tourId="dagboard-toolbar-full-screen"
        />
      )}
      <MoreMenu
        saved={saved}
        fullScreen={
          compact ? { ...fullScreen, onClick: toggleFullView } : undefined
        }
      />
      {/* The header's assistant, on a page whose navbar takes its place */}
      <ShellActions />
    </Group>
  );
}
