import { dateToLocalText } from '@microquant/model/core/utils/date-utils';

import type { DatetimeVizWidgetProps } from './config.ts';
import { SingleValue } from '../../shared/SingleValue.tsx';

export default function DateTimeWidget({
  inputs: { '': timestamp },
  settings: { Format: dateFormatStr },
}: DatetimeVizWidgetProps) {
  const text = timestamp ? dateToLocalText(timestamp, dateFormatStr!, undefined, true) : '';

  return <SingleValue>{text}</SingleValue>;
}
