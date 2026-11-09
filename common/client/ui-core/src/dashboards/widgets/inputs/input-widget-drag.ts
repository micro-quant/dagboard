// Edit mode moves an input widget by dragging it onto another widget, the input panel, a tab or an
// output panel. The drag carries the widget's id under its own type, never as plain text, which
// any text field would take as a drop and write into itself, and the drop targets only take and
// highlight a drag of that type: a file or text dragged over the dagboard is none of theirs.
import { useState, type DragEvent } from 'react';

/** The drag's type, lowercase, as browsers list a drag's types. */
export const INPUT_WIDGET_DRAG = 'application/x-dagboard-input-widget';

/** Starts the drag of input widget `widgetId`. */
export function startInputWidgetDrag(event: DragEvent, widgetId: number): void {
  event.dataTransfer.setData(INPUT_WIDGET_DRAG, String(widgetId));
  event.dataTransfer.effectAllowed = 'move';
}

/** Whether the drag is an input widget's, which a drag over a target tells by its types alone. */
const isInputWidgetDrag = (event: DragEvent): boolean =>
  [...event.dataTransfer.types].includes(INPUT_WIDGET_DRAG);

/** The id of the input widget dropped, or undefined for any other drop. */
function droppedInputWidget(event: DragEvent): number | undefined {
  if (!isInputWidgetDrag(event)) return undefined;
  const id = Number(event.dataTransfer.getData(INPUT_WIDGET_DRAG));
  return Number.isInteger(id) ? id : undefined;
}

/**
 * A drop target for input widgets while `enabled`: whether a widget's drag is over it, and the
 * handlers that call `drop` with the widget's id. Entering and leaving its children are counted, so
 * it's over the target itself while the count is 1.
 */
export function useInputWidgetDrop(enabled: boolean, drop: (widgetId: number) => void) {
  const [entered, setEntered] = useState(0);
  const handlers = {
    onDragOver: (event: DragEvent) => {
      if (enabled && isInputWidgetDrag(event)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
      }
    },
    onDragEnter: (event: DragEvent) => {
      if (!isInputWidgetDrag(event)) return;
      event.stopPropagation();
      setEntered((count) => count + 1);
    },
    onDragLeave: (event: DragEvent) => {
      if (!isInputWidgetDrag(event)) return;
      event.stopPropagation();
      setEntered((count) => count - 1);
    },
    onDragEnd: (event: DragEvent) => {
      event.stopPropagation();
      setEntered(0);
    },
    onDrop: (event: DragEvent) => {
      setEntered(0);
      const widgetId = droppedInputWidget(event);
      if (!enabled || widgetId === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      drop(widgetId);
    },
  };
  return { over: enabled && entered === 1, handlers };
}
