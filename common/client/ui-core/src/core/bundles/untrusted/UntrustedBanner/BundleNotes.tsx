// The notes a preview's banner adds on the bundle it shows: the dagboard a link named that its
// source doesn't have, and the data files the app left out of it.
import { Text } from '@mantine/core';
import { formatList, t } from '@microquant/model/core/i18n/locale';

import { originText, SOURCE_LIMIT_TEXT } from '../../sources/sources.ts';
import type { OutsideBundle } from '../untrusted-store.ts';

// The dagboard the link named, which the source doesn't have, and the one shown in its place
export function Missing({
  bundle: { missing, origin },
  dashboardId,
}: {
  bundle: OutsideBundle;
  dashboardId: string;
}) {
  if (missing === undefined) return null;
  return (
    <Text size="sm" fw={500} data-testid="untrusted-missing">
      {t(
        "The link names the dagboard {missing}, which {origin} doesn't have: it may have been renamed or removed since the link was shared, or be in another folder. {name} shows instead.",
        { missing, origin: originText(origin), name: dashboardId }
      )}
    </Text>
  );
}

/** The data files the app left out of a source, since they'd pass what it reads. */
export function Skipped({ bundle: { skipped = [] } }: { bundle: OutsideBundle }) {
  if (skipped.length === 0) return null;
  return (
    <Text size="sm" data-testid="untrusted-skipped">
      {t(
        'Only {limit} of it was read, leaving out {count, plural, one {the data file} other {# data files}} {files}.',
        {
          limit: SOURCE_LIMIT_TEXT,
          count: skipped.length,
          files:
            skipped.length > 3
              ? t('{files}, and more', { files: skipped.slice(0, 3).join(', ') })
              : formatList(skipped),
        }
      )}
    </Text>
  );
}
