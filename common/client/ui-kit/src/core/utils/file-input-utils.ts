import { t } from '@microquant/model/core/i18n/locale';
import type { Any } from '@microquant/model/dashboards/types/LatestWidgetConfig';

import { fileNameBase } from './file-name.ts';

const mimeTypeToFileExtensionMap: Record<string, string> = {
  'image/svg+xml': '.svg',
  'image/png': '.png',
  'image/jpeg': '.jpeg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'text/csv': '.csv',
  'text/plain': '.txt',
  'text/tab-separated-values': '.tsv',
  'application/json': '.json',
  'application/pdf': '.pdf',
  'application/vnd.apache.parquet': '.parquet',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/zip': '.zip',
};

function getExtensionFromMimeType(mimeType: string): string {
  return mimeTypeToFileExtensionMap[mimeType] ?? '';
}

/** The first `count` bytes of a base64 value, as a binary string, or '' when it isn't base64. */
function leadingBytes(base64: string, count: number): string {
  try {
    return atob(base64.slice(0, Math.ceil(count / 3) * 4)).slice(0, count);
  } catch {
    return '';
  }
}

/**
 * The file's MIME type, read from its first bytes where the browser gave none or an unclear one:
 * a Parquet file has none, as browsers don't know `.parquet`, and Windows gives a CSV the
 * type of an Excel 97-2003 workbook, whose files start with the bytes of an OLE compound file.
 */
export function fileMimeType(anybytes: Any): string {
  // a value read back from JSON has no type_ref where it was empty
  const { typeRef = '', value = '' } = anybytes;
  if (typeRef === '' && leadingBytes(value, 4) === 'PAR1') {
    return 'application/vnd.apache.parquet';
  }
  if (
    typeRef === 'application/vnd.ms-excel' &&
    leadingBytes(value, 4) !== '\xD0\xCF\x11\xE0'
  ) {
    return 'text/csv';
  }
  return typeRef;
}

/** The file's name, as the value keeps none: `name` with the extension its type gives. */
export function fileName(anybytes: Any, name: string): string {
  return `${name}${getExtensionFromMimeType(fileMimeType(anybytes))}`;
}

/** The file's size in bytes, from its base64 text. */
export function fileSize(anybytes: Any): number {
  const { value = '' } = anybytes;
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((value.length * 3) / 4) - padding);
}

export function anyToFile(anybytes: Any) {
  const blob = new Blob([anybytes.value], { type: anybytes.typeRef });
  return new File([blob], fileName(anybytes, 'unknown'), {
    type: anybytes.typeRef,
  });
}

// Base64 of the bytes, built from a string per chunk rather than per byte, so a file of tens of
// MB encodes in well under a second. The chunk stays under the engines' argument limit.
const CHUNK = 0x8000;

export function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    parts.push(
      String.fromCharCode.apply(
        null,
        bytes.subarray(i, i + CHUNK) as unknown as number[]
      )
    );
  }
  return btoa(parts.join(''));
}

/** The bytes of a base64 text; it throws when the text isn't base64. */
export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * The name the file downloads as: `label`, with only what a file name can't hold made `_`, or a
 * generic word where nothing of it can be kept, with the extension its type gives.
 */
function downloadFileName(anybytes: Any, label: string): string {
  return fileName(anybytes, fileNameBase(label) || t('File'));
}

// How long the file's URL outlives the click: Firefox may still be reading it after the click
// returns.
const REVOKE_AFTER = 40_000;

/**
 * Saves the file to the user's downloads, named after `label`: its bytes in a Blob, with the type
 * its first bytes give where the value has none, on a temporary `<a download>`.
 */
export function downloadFile(anybytes: Any, label: string): void {
  const blob = new Blob([base64ToBytes(anybytes.value)], {
    type: fileMimeType(anybytes) || 'application/octet-stream',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = downloadFileName(anybytes, label);
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER);
  }
}

export function fileToAny(file: File): Promise<Any> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.addEventListener('load', (event) => {
      try {
        const buffer = event.target?.result as ArrayBuffer;
        resolve({
          typeRef: file.type,
          value: bytesToBase64(new Uint8Array(buffer)),
        });
      } catch (error) {
        reject(error);
      }
    });
    reader.addEventListener('error', () => reject(reader.error));

    reader.readAsArrayBuffer(file);
  });
}
