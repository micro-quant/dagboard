// Environments, for a backend that pins the workspace's environment: the release of Python and
// its packages that the Logic Bricks run on.
import { Stack } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import {
  PythonEnvironment,
  useEnvironmentRelease,
} from '../../sources/EnvironmentUpdate.tsx';
import type { SharedSection } from './shared-section.ts';

/** The environments the Logic Bricks run on: Python's, which the workspace pins. */
function Environments() {
  return (
    <Stack gap={0}>
      <PythonEnvironment />
    </Stack>
  );
}

export const ENVIRONMENTS: SharedSection = {
  id: 'environments',
  get label() {
    return t('Environments');
  },
  icon: 'tabler:cpu',
  useStatus: useEnvironmentRelease,
  Component: Environments,
};
