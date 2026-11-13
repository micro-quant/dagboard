// A field's value as the Card shows it, by its type and format.
import { t } from '@microquant/model/core/i18n/locale';
import { cellTimeText } from '@microquant/model/core/utils/date-utils';
import { fileMimeType, fileSize } from '@microquant/ui-kit/core/utils/file-input-utils.ts';
import { formatBytes } from '@microquant/ui-kit/core/utils/format-bytes.ts';
import { getHumanReadableMimeType } from '@microquant/ui-kit/core/custom/CustomFileInput.tsx';

import { formatNumber } from '../col-utils.ts';
import { isFile, type Field, type FieldValue } from './field.ts';
import { isEmpty } from './value.ts';

/**
 * A field's value as the card shows it, by its type and format. Empty shows as a dash, a boolean
 * too, so that a cell with no value isn't shown as No. A card that shows a datetime draws again
 * when the time zone changes (useLocaleChoice).
 */
export function formatFieldValue(field: Field, value: FieldValue): string {
  if (isEmpty(value)) {
    return '—';
  }
  switch (field.type) {
    case 'number':
      return formatNumber(value, field.format || '0,0.[0000]');
    case 'int':
      return formatNumber(value, field.format || '0,0');
    case 'boolean':
      return value ? t('Yes') : t('No');
    // As a table shows its columns: a datetime in the time zone chosen in Settings, or in
    // UTC where it's "Automatic"; a date, which is a day, in UTC
    case 'date':
      return cellTimeText(value as Date, field.format || 'YYYY-MM-DD', 'date');
    case 'datetime':
      return cellTimeText(
        value as Date,
        field.format || 'YYYY-MM-DD HH:mm:ss',
        'datetime'
      );
    case 'multiselect':
      return (value as string[]).join(', ');
    // what the file is and its size, as the file input shows it
    case 'file':
      return isFile(value)
        ? `${getHumanReadableMimeType(fileMimeType(value))}, ${formatBytes(fileSize(value))}`
        : '—';
    // Text and a choice show as they are
    default:
      return String(value);
  }
}
