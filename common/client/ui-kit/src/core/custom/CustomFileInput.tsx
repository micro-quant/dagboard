import { t } from '@microquant/model/core/i18n/locale';
import { useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  FileInput,
  Flex,
  Group,
  Image,
  Text,
  type FileInputProps,
} from '@mantine/core';
import type { Any } from '@microquant/model/dashboards/types/LatestWidgetConfig';

import CustomIcon from './CustomIcon.tsx';
import {
  anyToFile,
  downloadFile,
  fileMimeType,
  fileSize,
  fileToAny,
} from '../utils/file-input-utils.ts';
import { formatBytes } from '../utils/format-bytes.ts';

/**
 * A file field: what file it holds and its size, its download, and a clear button. The file
 * downloads named after `downloadName`, else the field's label where it's text, as a form's label
 * with its type hints isn't.
 */
export const CustomFileInput = ({
  value,
  onChange,
  hideDownload = false,
  downloadName,
  error,
  ...props
}: Omit<FileInputProps, 'onChange' | 'value'> & {
  value: Any | null;
  onChange: (anybytes: Any | null) => void;
  hideDownload?: boolean;
  downloadName?: string;
}) => {
  // A new File from the whole base64 text only when the value changes, not on each render
  const file = useMemo(() => (value ? anyToFile(value) : null), [value]);
  // Why the file picked last couldn't be read, such as one deleted or changed since it was
  // picked, or one too large for the browser to hold: the field keeps the file it had
  const [unread, setUnread] = useState<string>();
  // Each pick or clear, counted: a large file takes a while to read, so a read that finishes after
  // a later pick or clear is dropped, and the field holds what the user chose last
  const picks = useRef(0);

  return (
    <FileInput
      {...props}
      value={file}
      error={unread ?? error}
      onChange={(payload) => {
        setUnread(undefined);
        const pick = ++picks.current;
        if (payload != null) {
          fileToAny(payload).then(
            (anybytes) => {
              if (pick === picks.current) onChange?.(anybytes);
            },
            (problem: unknown) =>
              pick === picks.current &&
              setUnread(
                t("Couldn't read {name}: {reason}", {
                  name: payload.name,
                  reason: unreadReason(problem),
                })
              )
          );
        } else {
          onChange?.(null);
        }
      }}
      // what the file is and its size, whatever its type, even none, as a Parquet file has
      valueComponent={() =>
        value ? (
          <Group gap="xs" wrap="nowrap">
            {fileMimeType(value).startsWith('image/') && (
              <Image
                src={`data:${value.typeRef};base64,${value.value}`}
                mah="30px"
                maw="50px"
                fit="contain"
              />
            )}

            <Text>{getHumanReadableMimeType(fileMimeType(value))}</Text>
            <Text c="dimmed" size="sm">
              {formatBytes(fileSize(value))}
            </Text>
          </Group>
        ) : null
      }
      rightSection={
        <Flex>
          {value?.value && !hideDownload && (
            <ActionIcon
              onClick={() =>
                downloadFile(
                  value,
                  downloadName ??
                    (typeof props.label === 'string' ? props.label : '')
                )
              }
              aria-label={t('Download file')}
            >
              <CustomIcon icon="tabler:download" />
            </ActionIcon>
          )}

          {value?.value && (
            <ActionIcon
              onClick={() => {
                picks.current += 1;
                setUnread(undefined);
                onChange?.(null);
              }}
              aria-label={t('Clear file')}
            >
              <CustomIcon icon="tabler:x" />
            </ActionIcon>
          )}
        </Flex>
      }
      // Room for both buttons at the theme's default size, which is over WCAG's 24 px target
      rightSectionWidth={60}
    />
  );
};

/** Why a file couldn't be read, in words for people. */
function unreadReason(problem: unknown): string {
  // A file too large for a string of its bytes, which the browser can't make
  if (problem instanceof RangeError) return t('The file is too large.');
  // A DOMException, as FileReader fails with, is an Error in browsers but not in every runtime
  const { message } = (problem ?? {}) as { message?: unknown };
  return typeof message === 'string' && message !== ''
    ? message
    : t('Try again.');
}

const mimeTypeMap = (): Record<string, string> => ({
  'image/svg+xml': t('SVG Image'),
  'image/png': t('PNG Image'),
  'image/jpeg': t('JPEG Image'),
  'image/jpg': t('JPG Image'),
  'image/gif': t('GIF Image'),
  'image/webp': t('WebP Image'),
  'text/csv': t('CSV File'),
  'text/plain': t('Text File'),
  'application/pdf': t('PDF Document'),
  'application/vnd.apache.parquet': t('Parquet File'),
  'application/vnd.ms-excel': t('Excel Spreadsheet'),
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    t('Word Document'),
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
    t('Excel Spreadsheet'),
  'application/octet-stream': t('File'),
  '': t('File'),
});

// Subtypes whose short name isn't the subtype itself
const SUBTYPE_NAMES: Record<string, string> = {
  'tab-separated-values': 'TSV',
  'zip-compressed': 'ZIP',
};

/**
 * A name for a file's MIME type: its own where the app has one, otherwise one made from its
 * subtype, such as JSON File for `application/json`, and File for no type at all.
 */
export const getHumanReadableMimeType = (mimeType: string): string => {
  const known = mimeTypeMap()[mimeType];
  if (known !== undefined) return known;
  const subtype = (mimeType.split(';')[0]!.split('/')[1] ?? '')
    .trim()
    .toLowerCase()
    .replace(/^(x-|vnd\.)/, '')
    .split('+')[0]!
    .split('.')
    .pop()!
    .replace(/^x-/, '');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(subtype)) return t('File');
  return t('{type} File', {
    type: SUBTYPE_NAMES[subtype] ?? subtype.toUpperCase(),
  });
};
