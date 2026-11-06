// Where Lightweight Charts draws the Stock Chart's plot, which the chart's marker, its drag and its
// Reset zoom button are placed by.
import type { IChartApi } from 'lightweight-charts';

/** Where the chart draws its first pane's plot, in its container, and the space on its right. */
export interface Plot {
  left: number;
  top: number;
  width: number;
  height: number;
  right: number;
}

/**
 * The first pane's plot, right of the left scale, in a container `containerWidth` wide, or none
 * before the chart has laid out its scales.
 */
export function plotOf(chart: IChartApi, containerWidth: number): Plot | undefined {
  const left = chart.priceScale('left').width();
  const width = chart.timeScale().width();
  const { height } = chart.paneSize(0);
  return width > 0 && height > 0
    ? {
        left,
        top: 0,
        width,
        height,
        right: containerWidth - left - width,
      }
    : undefined;
}
