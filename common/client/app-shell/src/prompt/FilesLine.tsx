import { Text } from '@mantine/core';
import type { CodeImportLimits } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import { pickedOf, vendorLine } from '@microquant/ui-core/core/code-import/conversion.ts';

interface FilesLineProps {
  /** Why the conversion wouldn't take the files, or the repo, if it wouldn't. */
  problem: string | undefined;
  /** A folder dropped with the files and left out, by its name. */
  folder: string | undefined;
  files: File[];
  repo: string;
  limits: CodeImportLimits;
  /** The AI vendor's name, which gets the files. */
  vendor: string | undefined;
  large: boolean;
}

/**
 * Why the conversion wouldn't take the files, or that a folder dropped was left out, else what the
 * AI vendor gets of them, under the prompt, which the welcome's gap already spaces.
 */
export function FilesLine({ problem, folder, files, repo, limits, vendor, large }: FilesLineProps) {
  const converts = files.length > 0 || repo !== '';
  const lineGap = large ? 0 : 8;
  const alert = problem ?? (folder === undefined ? undefined : t('{name} is a folder: add the files in it.', { name: folder }));
  return alert !== undefined ? (
    <Text size="sm" c="red" role="alert" px={4} mt={lineGap}>
      {alert}
    </Text>
  ) : (
    converts && (
      <Text size="xs" c="dimmed" px={4} mt={lineGap} data-testid="prompt-vendor">
        {vendorLine(vendor, repo === '' ? pickedOf(files, '', limits).code?.name : undefined)}
      </Text>
    )
  );
}
