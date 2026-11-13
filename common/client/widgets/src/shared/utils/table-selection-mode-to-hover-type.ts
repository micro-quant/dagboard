import type { DataframeSelectionMode } from '../../visualizations/table/config.ts';
import type { SelectionType } from '../custom/CustomTableWidget.tsx';

export function tableSelectionModeToSelectionType(
  selectionMode: DataframeSelectionMode | undefined
): SelectionType {
  switch (selectionMode) {
    case 'single-row':
    case 'multiple-rows':
      return 'row';
    case 'single-col':
    case 'multiple-cols':
      return 'column';
    case 'cell':
      return 'cell';
    case 'range':
      return 'range';
    // No Selection Mode, or one this version doesn't know
    default:
      return 'default';
  }
}
