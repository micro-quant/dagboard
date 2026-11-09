// What a screen reader says of a regression chart, in place of ECharts' default description, which
// reads each point's X and Y as one run of raw floats, and the regression line point by point. It
// says what is plotted against what, how many points there are and the ranges they span, and where
// the regression line runs, in the chosen language and number format.

import { t } from '@microquant/model/core/i18n/locale';

import { valueWritten } from '../../shared/utils/chart-description.ts';

/** A regression as the description reads it: X's and Y's ids, its points, and its line's points. */
interface DescribedRegression {
  x: string;
  y: string;
  points: readonly (readonly number[])[];
  fit: readonly (readonly number[])[];
}

// The points whose X and Y are both numbers
const finite = (points: readonly (readonly number[])[]) =>
  points.filter(
    (point): point is readonly [number, number] =>
      Number.isFinite(point[0]) && Number.isFinite(point[1])
  );

// The least and greatest of `values`, written
function rangeOf(values: readonly number[]): { least: string; most: string } {
  return {
    least: valueWritten(values.reduce((min, value) => Math.min(min, value))),
    most: valueWritten(values.reduce((max, value) => Math.max(max, value))),
  };
}

// What the description says of a regression's points: their count, and the ranges of X and Y
function pointsSaid({ x, y, points }: DescribedRegression): string {
  const xs = rangeOf(points.map(([value]) => value!));
  const ys = rangeOf(points.map(([, value]) => value!));
  return t(
    '{count, plural, one {# point} other {# points}}, {x} from {xLeast} to {xMost}, {y} from {yLeast} to {yMost}.',
    { count: points.length, x, y, xLeast: xs.least, xMost: xs.most, yLeast: ys.least, yMost: ys.most }
  );
}

// Where the regression line runs: its estimates at its least X and its greatest
function lineSaid(fit: readonly (readonly [number, number])[]): string {
  const start = fit.reduce((min, point) => (point[0] < min[0] ? point : min));
  const end = fit.reduce((max, point) => (point[0] > max[0] ? point : max));
  return t('The regression line runs from {startY} at {startX} to {endY} at {endX}.', {
    startX: valueWritten(start[0]),
    startY: valueWritten(start[1]),
    endX: valueWritten(end[0]),
    endY: valueWritten(end[1]),
  });
}

/**
 * The description of a regression chart: Y against X's series, each one's points, and the line of
 * the estimated Y, which all the regressions share.
 */
export function describeRegression(regressions: readonly DescribedRegression[]): string {
  const plotted = regressions
    .map((regression) => ({ ...regression, points: finite(regression.points) }))
    .filter(({ points }) => points.length > 0);
  if (!plotted.length) return t('Regression chart with no data.');
  const [first] = plotted;
  const heading =
    plotted.length == 1
      ? t('Regression chart of {y} against {x}.', { y: first!.y, x: first!.x })
      : t('Regression chart of {y} against {count, plural, one {# series} other {# series}}: {names}.', {
          y: first!.y,
          count: plotted.length,
          names: plotted.map(({ x }) => x).join(', '),
        });
  const fit = finite(first!.fit);
  return [heading, ...plotted.map(pointsSaid), ...(fit.length ? [lineSaid(fit)] : [])].join(' ');
}
