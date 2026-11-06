import { Box, Tooltip } from '@mantine/core';
import type { Source } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { accessLabel } from './source-row.ts';

/**
 * What the app may do there, as an icon: what the place lets it, found as the source is read, and
 * read-write still while the browser asks for the access again, as after a reload. A git source's
 * says which branch its saves are pushed to.
 */
export function AccessIcon({
  access,
  lapsed = false,
  pushesTo,
}: {
  access: Source['access'];
  lapsed?: boolean;
  pushesTo?: string;
}) {
  const readWrite = access === 'read-write';
  const label = accessLabel(access, lapsed, pushesTo);
  return (
    <Tooltip label={label} withArrow>
      <Box
        component="span"
        role="img"
        aria-label={readWrite ? t('Read-write') : t('Read-only')}
        data-testid="source-access"
        data-access={access}
        style={{ display: 'inline-flex', flexShrink: 0 }}
      >
        <CustomIconWrapper
          icon={readWrite ? 'tabler:pencil' : 'tabler:lock'}
          size="xs"
        />
      </Box>
    </Tooltip>
  );
}
