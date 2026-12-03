import { formatNumber } from '../../shared/utils/col-utils.ts';
import type { FloatVizWidgetProps } from './config.ts';
import { SingleValue } from '../../shared/SingleValue.tsx';

export default function FloatOutputWidget({
  inputs: { '': text },
  settings: { 'Number Format': formatStr },
}: FloatVizWidgetProps) {
  return (
    <SingleValue>
      {/* NaN when missing; zero is a number to format too */}
      {text === null || isNaN(text) ? 'NaN' : formatNumber(text, formatStr!)}
    </SingleValue>
  );
}
