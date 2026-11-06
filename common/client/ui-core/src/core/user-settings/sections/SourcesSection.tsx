// Sources, for a backend with sources side by side: Trusted sources, whose bricks and dagboards
// the workspace uses.
import { Stack } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import {
  TrustedSources,
  useAddedSources,
} from '../../sources/SourcesSettings.tsx';
import type { SharedSection } from './shared-section.ts';

/** How many sources the user added, once they're listed. */
function useSourcesStatus(): string | undefined {
  const added = useAddedSources();
  if (added === undefined) return undefined;
  return t(
    '{added, plural, =0 {None added} one {# source} other {# sources}}',
    { added }
  );
}

/** Trusted sources, a ruled group as the other sections' are. */
function Sources() {
  return (
    <Stack gap={0}>
      <TrustedSources />
    </Stack>
  );
}

export const SOURCES: SharedSection = {
  id: 'sources',
  get label() {
    return t('Sources');
  },
  icon: 'tabler:folders',
  useStatus: useSourcesStatus,
  Component: Sources,
};
