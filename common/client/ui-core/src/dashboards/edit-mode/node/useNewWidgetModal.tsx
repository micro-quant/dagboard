import { useWindowEvent } from '@mantine/hooks';
import { modals } from '@mantine/modals';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';

import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import type { WidgetPlacement } from '../placement.ts';
import { FocusInDialog } from './FocusInDialog.tsx';
import { useEditorModal } from './useEditorModal.tsx';

type SelectionComponentProps = {
  onSelect: (selectedNode: NodeType | null) => void;
  nodesById: Record<number, NodeType>;
};

type UseNewWidgetOptions<P> = {
  title: string;
  /** The picker, which takes the selection's props and those of `additionalProps` */
  SelectionComponent: React.ComponentType<SelectionComponentProps & P>;
  /** The selection's other props, for where the + that opened it was: `{}` for a picker with none */
  additionalProps: (placement?: WidgetPlacement) => P;
};

/** The pickers' dialog: one at a time */
const NEW_WIDGET_MODAL_ID = 'new-widget';

/**
 * Marks the picker's content, which is in the page only while the picker is the dialog shown: the
 * dialogs show one at a time, the last opened, such as the editor of the brick picked.
 */
const PICKER = 'data-new-widget-picker';

/**
 * Closes the picker for another dialog that takes the focus as it opens, such as the app's Make.
 * Closed otherwise, the picker gives the focus back, 10 ms later, to what had it as the
 * picker opened, such as the + menu's item while it fades, which takes it from the other dialog.
 */
export function closeNewWidgetModalForAnother() {
  modals.updateModal({ modalId: NEW_WIDGET_MODAL_ID, returnFocus: false });
  modals.closeAll();
}

export const useNewWidgetModal = <P extends object>({
  title,
  SelectionComponent,
  additionalProps,
}: UseNewWidgetOptions<P>) => {
  const nodesById = useDagboardContext((s) => s.nodesById);

  const openEditor = useEditorModal();

  // Escape closes the picker, even with its list open, where Mantine's own would close the list only.
  // Only while the picker is the dialog shown: over it, the brick's editor stays open with its
  // edits, and Escape in it closes only an open list, menu or popover.
  useWindowEvent('keydown', (e) => {
    if (e.key === 'Escape' && document.querySelector(`[${PICKER}]`)) {
      modals.closeAll();
    }
  });

  // The new widget or brick goes where the + that opened the picker was, if one did
  return (placement?: WidgetPlacement) =>
    modals.open({
      modalId: NEW_WIDGET_MODAL_ID,
      title,
      size: 'lg',
      closeOnEscape: false,
      children: (
        <div {...{ [PICKER]: true }} style={{ display: 'contents' }}>
          {/* Shown again as the brick's editor closes, it takes the focus back */}
          <FocusInDialog />
          <SelectionComponent
            nodesById={nodesById}
            {...additionalProps(placement)}
            onSelect={(selectedNode) => {
              if (selectedNode) {
                openEditor(selectedNode, undefined, placement);
              }
            }}
          />
        </div>
      ),
    });
};
