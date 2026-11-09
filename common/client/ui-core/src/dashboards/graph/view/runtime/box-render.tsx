// How the read-only graph draws a box: its runtime box, whose slots' handles are dots that its
// wires meet.
import RuntimeBox, {
  handleStyle,
  type HandlePlace,
} from '../../RuntimeBox.tsx';
import type { BoxProps } from '../view-types.ts';
import { HANDLE_SIZE } from '../wires.ts';
import type { RuntimeModel } from './useRuntimeModel.ts';

/** A box's handle: a dot on its edge, which its wires meet */
function boxHandle({ type, slot, top }: HandlePlace) {
  return (
    <div
      aria-hidden
      data-handle-type={type}
      data-handle-slot={slot}
      style={{
        ...handleStyle,
        position: 'absolute',
        top,
        [type === 'target' ? 'left' : 'right']: -HANDLE_SIZE / 2,
        transform: 'translateY(-50%)',
        borderRadius: '50%',
        pointerEvents: 'none',
      }}
    />
  );
}

/** The view's `renderBox` for the read-only graph's boxes, by their ids */
export function renderRuntimeBox(byId: RuntimeModel['byId']) {
  return (id: string, props: BoxProps) => (
    <RuntimeBox data={byId.get(id)!.data} handle={boxHandle} {...props} />
  );
}
