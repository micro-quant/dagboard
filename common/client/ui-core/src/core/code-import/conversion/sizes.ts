// Files' sizes in the chosen formats, as the limits' checks and the pick's list say them.
import { numberFormat } from '@microquant/model/core/i18n/locale';

export const MB = 1024 * 1024;

/**
 * `bytes` in megabytes of 1,024 KB, in the chosen formats: "2.5 MB", or with `exact` false, as a
 * limit says it, "20 MB".
 */
export const megabytes = (bytes: number, exact = true) =>
  numberFormat({
    style: 'unit',
    unit: 'megabyte',
    minimumFractionDigits: exact ? 1 : 0,
    maximumFractionDigits: 1,
  }).format(bytes / MB);

/** `bytes` in kilobytes of 1,024 bytes, at least 1, in the chosen formats: "12 kB". */
export const kilobytes = (bytes: number) =>
  numberFormat({ style: 'unit', unit: 'kilobyte', maximumFractionDigits: 0 }).format(
    Math.max(1, Math.round(bytes / 1024))
  );

/** A file's name and size, in the chosen formats: "big.csv (2.5 MB)". */
export const fileLabel = ({ name, size }: File) =>
  `${name} (${size < MB ? kilobytes(size) : megabytes(size)})`;
