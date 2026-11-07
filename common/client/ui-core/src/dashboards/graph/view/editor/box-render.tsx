// How the graph editor draws a box: the view's element for it, named by its box's label, with the
// editor's box inside, whose slots' handles are dots that wires are drawn from and to.
import EditorBox, { type EditorHandlePlace } from '../../EditorBox.tsx';
import classes from '../graph-view.module.css';
import type { BoxProps } from '../view-types.ts';
import type { EditorViewBox } from './editor-boxes.ts';

/** A slot's handle: a dot on its box's edge, which a wire is drawn from or to */
export function boxHandle({
  type,
  slot,
  'data-tour': dataTour,
  connectable,
  style,
}: EditorHandlePlace) {
  return (
    <div
      aria-hidden
      className={classes.handle}
      data-tour={dataTour}
      data-handle-type={type}
      data-handle-slot={slot}
      data-connectable={connectable || undefined}
      style={{ ...style, ...(!connectable && { cursor: 'inherit' }) }}
    />
  );
}

/**
 * The view's `renderBox` for the editor's boxes, by their ids: each box's handles take wires
 * unless the graph is locked
 */
export function renderEditorBox(
  byId: ReadonlyMap<string, EditorViewBox>,
  locked: boolean
) {
  return (id: string, props: BoxProps) => {
    const { data } = byId.get(id)!;
    return (
      <div {...props} aria-label={data.label}>
        <EditorBox data={data} connectable={!locked} handle={boxHandle} />
      </div>
    );
  };
}
