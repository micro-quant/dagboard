// The outside widget packages an update leaves as they are, since the user changed them too.
import { Text } from '@mantine/core';
import type { UpdatedFile } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

/** The outside widget packages the user changed too, whose versions the workspace keeps. */
export function KeptWidgets({ files }: { files: UpdatedFile[] }) {
  const kept = [
    ...new Set(files.filter(({ kept }) => kept).map(({ id }) => id)),
  ];
  return (
    <Text size="sm" data-testid="update-kept-widgets">
      {t(
        'Your workspace keeps its own version of the outside widgets {widgets}, which you changed too.',
        { widgets: kept.join(', ') }
      )}
    </Text>
  );
}
