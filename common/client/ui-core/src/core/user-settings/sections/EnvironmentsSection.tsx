// Environments, for a backend that pins the workspace's environment: the release of Python and
// its packages that the Logic Bricks run on. Where the edition adds tabs, such as the variables
// the bricks get, the section shows them after an Info tab with the release, as the multi-user
// edition's Environments page shows Info, Variables and Secrets, with the same icons.
import { Stack, Tabs } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { useEffect, useState } from 'react';

import { useShellSlots } from '../../layouts/main-layout/ShellSlots.tsx';
import {
  PythonEnvironment,
  useEnvironmentRelease,
} from '../../sources/EnvironmentUpdate.tsx';
import type { SharedSection } from './shared-section.ts';

/** The Info tab's id, which opens first. */
const INFO = 'info';

/** The environments the Logic Bricks run on: Python's, which the workspace pins, and the edition's tabs. */
function Environments({ part }: { part?: string }) {
  const { environmentTabs = [] } = useShellSlots();
  const known = (id: string | undefined) =>
    id !== undefined && environmentTabs.some((tab) => tab.id === id);
  const [tab, setTab] = useState(known(part) ? part! : INFO);
  // The dialog opened at a tab, such as from a brick that lacks a variable, when the part asked for changes
  useEffect(() => {
    if (known(part)) setTab(part!);
  }, [part]);
  if (environmentTabs.length === 0) {
    return (
      <Stack gap={0}>
        <PythonEnvironment />
      </Stack>
    );
  }
  return (
    <Tabs
      value={tab}
      onChange={(value) => value !== null && setTab(value)}
      keepMounted={false}
    >
      <Tabs.List>
        <Tabs.Tab
          value={INFO}
          leftSection={<CustomIconWrapper size="sm" icon="tabler:settings" />}
        >
          {t('Info')}
        </Tabs.Tab>
        {environmentTabs.map(({ id, label, icon }) => (
          <Tabs.Tab
            key={id}
            value={id}
            leftSection={<CustomIconWrapper size="sm" icon={icon} />}
            data-testid={`environment-tab-${id}`}
          >
            {label}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      <Tabs.Panel value={INFO}>
        <Stack gap={0}>
          <PythonEnvironment />
        </Stack>
      </Tabs.Panel>
      {environmentTabs.map(({ id, Component }) => (
        <Tabs.Panel key={id} value={id} pt="md">
          <Component />
        </Tabs.Panel>
      ))}
    </Tabs>
  );
}

export const ENVIRONMENTS: SharedSection = {
  id: 'environments',
  get label() {
    return t('Environments');
  },
  icon: 'tabler:cpu',
  // Its tabs, which the edition adds, such as `openSettings('variables')`
  parts: { variables: 'variables', secrets: 'secrets' },
  useStatus: useEnvironmentRelease,
  Component: Environments,
};
