import { t } from '@microquant/model/core/i18n/locale';
import { Group } from '@mantine/core';
import { EDIT_ICON } from '@microquant/ui-kit/core/utils/constants.ts';

import UnsavedChanges, {
  useHasUnsavedChanges,
} from '../../edit-mode/UnsavedChanges.tsx';
import { useDagboardSettings } from '../../input-panel/useDagboardSettings.tsx';
import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import { useViewOnly } from '../../providers/ViewOnlyContext.ts';
import { ToolbarButton } from '../ToolbarButton.tsx';
import type { PendingSwitch } from '../view-switch.ts';
import { preload } from './preload.ts';

/**
 * The toolbar's Edit, Graph and unsaved changes on a page without the toolbar, as in studio
 * and in a report, which have no edit bar any more either: a strip at the top of the page while
 * Edit is on, or while the dagboard shows its unsaved changes, so they can be saved or discarded
 * there. There, edit mode's Graph shows the graph in the dagboard's place, and, while Edit is on, a
 * gear opens the dagboard's settings, which have no toolbar ⋯ to be in. The menus and the
 * right-click menu still lead to edit mode.
 */
export function EditStrip({
  isEditing,
  isGraphOn,
  busy,
  narrow,
  toggleEdit,
  toggleGraph,
}: {
  isEditing: boolean;
  isGraphOn: boolean;
  /** The button whose press is pending */
  busy?: PendingSwitch['button'];
  narrow: boolean;
  toggleEdit: () => void;
  toggleGraph: () => void;
}) {
  // ** global state ** //
  const viewOnly = useViewOnly();
  const isRootDagboard = useDagboardContext((s) => s.isRootDagboard);
  const hasChanges = useHasUnsavedChanges();
  const openDagboardSettings = useDagboardSettings();

  if (viewOnly || !isRootDagboard || (!isEditing && !hasChanges)) {
    return null;
  }
  return (
    <Group
      justify="flex-end"
      wrap="wrap"
      gap="xs"
      px="md"
      py={6}
      flex="0 0 auto"
      className="display-none-during-browser-print"
      style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}
      data-tour="dagboard-edit-strip"
    >
      <UnsavedChanges narrow={narrow} />
      <Group wrap="nowrap" gap={4} onPointerEnter={preload} onFocus={preload}>
        <ToolbarButton
          label={t('Edit')}
          icon={EDIT_ICON}
          pressed={isEditing}
          busy={busy === 'edit'}
          showLabel={!narrow}
          onClick={toggleEdit}
          tourId="dagboard-toolbar-edit"
        />
        {isEditing && (
          <ToolbarButton
            label={t('Graph')}
            icon="tabler:binary-tree"
            pressed={isGraphOn}
            busy={busy === 'graph'}
            showLabel={!narrow}
            onClick={toggleGraph}
            tourId="dagboard-toolbar-graph"
          />
        )}
        {isEditing && (
          <ToolbarButton
            label={t('Dagboard settings')}
            icon="tabler:settings"
            onClick={openDagboardSettings}
            tourId="dagboard-toolbar-settings"
          />
        )}
      </Group>
    </Group>
  );
}
