import type { ECharts } from 'echarts/core';

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

// Where the chart's first grid draws its plot, which ECharts' API doesn't give but its model keeps
export function plotOf(chart: ECharts): Rect | undefined {
  type Grid = {
    coordinateSystem?: { getRect(): Rect & { x: number; y: number } };
  };
  const model = (
    chart as unknown as {
      getModel?: () => {
        getComponent(type: string, index: number): Grid | undefined;
      };
    }
  ).getModel?.();
  const rect = model?.getComponent('grid', 0)?.coordinateSystem?.getRect();
  return (
    rect && {
      left: rect.x,
      top: rect.y,
      width: rect.width,
      height: rect.height,
    }
  );
}
