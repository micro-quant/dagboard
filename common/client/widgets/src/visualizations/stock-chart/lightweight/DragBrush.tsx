import type { ChartLook } from '../../../shared/chart-theme.ts';
import type { Plot } from './plot.ts';

interface DragBrushProps {
  /** The pixels the drag spans so far, in the container. */
  brush: [number, number];
  plot: Plot;
  look: ChartLook;
}

/** The span of a drag across the plot, the plot's height, in the look's lines' color. */
export function DragBrush({ brush, plot, look }: DragBrushProps) {
  return (
    <div
      aria-hidden="true"
      style={{
        position: 'absolute',
        pointerEvents: 'none',
        left: Math.min(...brush),
        width: Math.abs(brush[1] - brush[0]),
        top: plot.top,
        height: plot.height,
        background: look.lines,
        opacity: 0.5,
      }}
    />
  );
}
