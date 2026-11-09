// Where a box sits in the graph, and the sides its inputs and outputs are on.

/** A point in the graph's own coordinates */
export interface XYPosition {
  x: number;
  y: number;
}

/** A side of a box, which the layout the browser keeps names its inputs' and outputs' by */
export type Side = 'left' | 'top' | 'right' | 'bottom';

export type AdditionalNodeProps = {
  position: XYPosition;
  sourcePosition: Side;
  targetPosition: Side;
  /** The layout put it there, and the user hasn't moved it, so it moves down off a taller box */
  auto?: true;
};
