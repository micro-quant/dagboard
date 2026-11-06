import type { Plot } from './plot.ts';

/** The plot's place, marked with `data-chart-plot`, as EChart's is, over the chart's canvases. */
export function PlotMarker({ plot }: { plot: Plot }) {
  return (
    <div
      data-chart-plot=""
      aria-hidden="true"
      style={{
        position: 'absolute',
        pointerEvents: 'none',
        left: plot.left,
        top: plot.top,
        width: plot.width,
        height: plot.height,
      }}
    />
  );
}
