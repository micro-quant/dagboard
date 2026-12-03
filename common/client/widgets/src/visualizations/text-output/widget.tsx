import type { TextVizWidgetProps } from './config.ts';
import { SingleValue } from '../../shared/SingleValue.tsx';

export default function TextOutputWidget({
  inputs: { '': text },
}: TextVizWidgetProps) {
  // below, we explicitely convert the string to a string b/c sometimes this widget is used for non-string values
  // which seems odd... maybe we can look into it at some point (check 'OutputValueVisualization' for where it is forcing all scalars to be TextOutputWidget)
  return (
    <SingleValue>
      {/* Blank when missing, as Int Output; other values as text */}
      {text === null || text === undefined ? null : `${text}`}
    </SingleValue>
  );
}
