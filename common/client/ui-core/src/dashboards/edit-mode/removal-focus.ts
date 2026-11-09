// Where the focus goes in Edit mode once a widget or a panel goes with the control that had it
import { keepFocusInPlace } from '../../core/utils/menu-focus.ts';

/** What a widget's pencil and ⋯ and a panel's ⋯ have, the controls the focus moves between */
const ITEM_CONTROL = '[data-item-control]';

/** The + that adds a brick, where the focus goes once no widget or panel control is left */
const addButton = () =>
  document.querySelector<HTMLElement>('[data-tour="dagboard-add-floating"]');

/** A box of the graph editor, which holds its brick's Edit node button */
const GRAPH_BOX = '[data-box-id]';

/** The graph's pane, which holds its boxes */
const GRAPH_PANE = '[data-tour="graph-view-pane"]';

/**
 * Called before a widget or a panel is removed, with the control that removes it or opened what
 * does: the focus that would fall to the page goes to the next widget's or panel's control, else
 * the one before, else the +, so the keys keep their place on the dagboard. In the graph editor,
 * where the control is in a brick's box, it goes to the next box, else the one before, else the
 * graph's pane, so the keys keep their place in the graph. It gives the function that stops the
 * check, for the component that owns it.
 */
export function keepFocusAfterRemoving(
  control: Element | null | undefined
): () => void {
  const box = control?.closest(GRAPH_BOX);
  if (box) {
    const pane = box.closest<HTMLElement>(GRAPH_PANE);
    return keepFocusInPlace(box, GRAPH_BOX, () =>
      pane?.isConnected ? pane : null
    );
  }
  return keepFocusInPlace(control, ITEM_CONTROL, addButton);
}
