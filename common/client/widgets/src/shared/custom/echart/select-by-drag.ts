import type { ECharts } from 'echarts/core';

/** Turns on or off the toolbox's zoom select, with which a drag across the plot selects a range. */
export function selectByDrag(chart: ECharts, active: boolean) {
  chart.dispatchAction({
    type: 'takeGlobalCursor',
    key: 'dataZoomSelect',
    dataZoomSelectActive: active,
  });
}
