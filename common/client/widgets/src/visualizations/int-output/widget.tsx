import { formatNumber } from '../../shared/utils/col-utils.ts';
import type { IntVizWidgetProps } from './config.ts';
import { SingleValue } from '../../shared/SingleValue.tsx';

export default function IntegerOutputWidget({
  inputs: { '': text },
  settings: { 'Number Format': formatStr },
}: IntVizWidgetProps) {
  return (
    <SingleValue>
      {/* Blank when missing; zero is a number to format too */}
      {text === null || text === undefined
        ? null
        : Number.isNaN(text)
          ? 'NaN'
          : formatNumber(text, formatStr!)}
    </SingleValue>
  );
}
