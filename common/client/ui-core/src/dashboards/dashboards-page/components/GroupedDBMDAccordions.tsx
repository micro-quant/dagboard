import { t } from '@microquant/model/core/i18n/locale';
import { useState } from 'react';
import { Accordion, Badge, Box, Group, Text } from '@mantine/core';
import {
  bucketLabel,
  orgLabel,
  PRIVATE_BUCKET,
  ROOT_ORG,
} from '@microquant/contracts/names';
import type { Source } from '@microquant/contracts/sources';
import {
  accordionName,
  accordionValue,
} from '@microquant/ui-kit/core/utils/accordion-value.ts';

import {
  sourceOfBucket,
  useWorkspaceSources,
} from '../../../core/sources/workspace-sources.ts';
import {
  ShareTabDialog,
  useHasShareTab,
} from '../../toolbar/ShareTabDialog.tsx';
import { ToolbarButton } from '../../toolbar/ToolbarButton.tsx';
import { DashboardList } from '../DashboardList.tsx';
import {
  NO_TAG,
  type GroupedDBMDGroupNode,
  type GroupedDBMDLeafNode,
  type GroupedDBMDNode,
} from './data-list-processing/utils/DBMD-list-processing-utils.ts';

interface GroupedDBMDAccordionsWrapperProps {
  data: GroupedDBMDNode[];
  level?: number;
  searchTerm: string;
}

// A group's heading, an org's or a bucket's, as people read it: the root org as
// "Global", a bucket that's a source's, where the backend has sources side by side, as its title,
// the private bucket as "Private", and a system bucket as what it's for
const groupLabel = (key: string, sources: readonly Source[] | undefined): string =>
  key === ROOT_ORG
    ? orgLabel(key)
    : (sourceOfBucket(key, sources)?.title ??
      (key === PRIVATE_BUCKET ? t('Private') : bucketLabel(key)));

// A section by tag has the tag's name, or "No tag"
const sectionLabel = (
  group: GroupedDBMDGroupNode,
  sources: readonly Source[] | undefined
): string =>
  group.tag
    ? group.key === NO_TAG
      ? t('No tag')
      : group.key
    : groupLabel(group.key, sources);

export function GroupedDBMDAccordionsWrapper({
  data,
  level = 0,
  searchTerm,
}: GroupedDBMDAccordionsWrapperProps) {
  if (data.length > 0 && data[0]!.type === 'leaf') {
    const leaf = data[0] as GroupedDBMDLeafNode;
    return (
      <DashboardList
        dashboardSearchData={leaf.items}
        searchTerm={searchTerm}
        listIndex={leaf.leafIndex}
        px={`calc(var(--mantine-spacing-sm) * ${level + 1})`}
      />
    );
  }

  return (
    <GroupedDBMDAccordions
      data={data as GroupedDBMDGroupNode[]}
      level={level}
      searchTerm={searchTerm}
    />
  );
}

interface GroupedDBMDAccordionsProps {
  data: GroupedDBMDGroupNode[];
  level?: number;
  searchTerm: string;
}

// A space's group has Share, where the edition has a share tab, which opens the tab for the whole
// space
function GroupedDBMDAccordions({
  data,
  level = 0,
  searchTerm,
}: GroupedDBMDAccordionsProps) {
  // The groups the user collapsed, so that they stay collapsed as the list changes, such as when a
  // dagboard is starred, and a group that shows for the first time is open
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [sharing, setSharing] = useState<GroupedDBMDGroupNode>();
  const { data: listed } = useWorkspaceSources();
  const hasShareTab = useHasShareTab();

  const keys = data.map((g) => g.key);
  const opened = keys.filter((key) => !collapsed.includes(key));
  const onChange = (open: string[]) =>
    setCollapsed((was) => [
      // Those not listed now keep their state for when they're listed again
      ...was.filter((key) => !keys.includes(key)),
      ...keys.filter((key) => !open.includes(key)),
    ]);

  return (
    // A group's key, such as a tag, can have spaces, which the accordion's ids can't
    <Accordion
      multiple
      value={opened.map(accordionValue)}
      onChange={(values) => onChange(values.map(accordionName))}
    >
      {data.map((group, i) => (
        <Accordion.Item
          key={`${level}-${group.key}`}
          value={accordionValue(group.key)}
          styles={{
            item: {
              borderBottom:
                level !== 0 && i === data.length - 1
                  ? '1px solid transparent'
                  : undefined,
            },
          }}
        >
          {/* Share beside the control, as a button can't hold another */}
          <Group wrap="nowrap" gap={0}>
            <Accordion.Control
              styles={{
                control: {
                  paddingLeft: `calc(var(--mantine-spacing-sm) * ${level + 1})`,
                  paddingRight: `calc(var(--mantine-spacing-sm) * ${level + 1})`,
                },
              }}
            >
              <Group gap="xs" wrap="nowrap">
                {/* In the primary colour, at the shade the theme keeps over 4.5:1 in both schemes */}
                <Text c="var(--mantine-color-anchor)">
                  {sectionLabel(group, listed?.sources)}
                </Text>
                {/* A tag's section counts each dagboard with the tag, which others may show too */}
                {group.tag && (
                  <Badge size="sm" variant="default">
                    {group.tag.count}
                  </Badge>
                )}
              </Group>
            </Accordion.Control>
            {hasShareTab && group.space && (
              <Box pr={`calc(var(--mantine-spacing-sm) * ${level + 1})`}>
                <ToolbarButton
                  label={t('Share {name}', { name: groupLabel(group.key, listed?.sources) })}
                  icon="tabler:share"
                  onClick={() => setSharing(group)}
                  tourId="dagboard-list-share"
                />
              </Box>
            )}
          </Group>
          <Accordion.Panel
            styles={{
              content: {
                paddingLeft: 0,
                paddingRight: 0,
              },
            }}
          >
            <GroupedDBMDAccordionsWrapper
              data={group.children}
              level={level + 1}
              searchTerm={searchTerm}
            />
          </Accordion.Panel>
        </Accordion.Item>
      ))}
      {sharing?.space && (
        <ShareTabDialog
          title={groupLabel(sharing.key, listed?.sources)}
          {...sharing.space}
          opened
          onClose={() => setSharing(undefined)}
        />
      )}
    </Accordion>
  );
}
