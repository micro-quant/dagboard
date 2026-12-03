import { dateToUtcText } from '@microquant/model/core/utils/date-utils';

import type { DateVizWidgetProps } from './config.ts';
import { SingleValue } from '../../shared/SingleValue.tsx';

export default function DateWidget({
  inputs: { '': timestamp },
  settings: { Format: dateFormatStr },
}: DateVizWidgetProps) {
  const text = timestamp ? dateToUtcText(timestamp, dateFormatStr!, true) : '';

  return <SingleValue>{text}</SingleValue>;
}
