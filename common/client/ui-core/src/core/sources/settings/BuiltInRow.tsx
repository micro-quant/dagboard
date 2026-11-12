import { useState } from 'react';
import { Text } from '@mantine/core';
import type { BuiltInSource } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import { AccessIcon } from './AccessIcon.tsx';
import { ListRow, RowDetails, SourceLine } from './SourceLine.tsx';
import { builtInLine } from './source-row.ts';

/**
 * One of the app's own libraries, read-only at its release, which the app's releases update: a
 * click shows what it holds, for those the app knows.
 * @deprecated Settings lists no built-in source: the app's libraries are its default sources, which SourceRow shows.
 */
export function BuiltInRow({ source }: { source: BuiltInSource }) {
  const [opened, setOpened] = useState(false);
  const line = builtInLine(source.library);
  return (
    <ListRow data-testid="built-in-source" data-source={source.library}>
      <SourceLine
        access={<AccessIcon access="read-only" />}
        name={source.library}
        kind={t('Built in')}
        version={source.tag}
        {...(line !== undefined && {
          opened,
          onToggle: () => setOpened(!opened),
        })}
      />
      {line !== undefined && (
        <RowDetails shown={opened}>
          <Text size="xs" c="dimmed">
            {line}
          </Text>
        </RowDetails>
      )}
    </ListRow>
  );
}
