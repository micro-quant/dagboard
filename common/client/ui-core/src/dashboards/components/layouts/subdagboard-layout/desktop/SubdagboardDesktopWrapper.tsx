import { t } from '@microquant/model/core/i18n/locale';
import { memo, useMemo, type ReactNode } from 'react';
import { Center, Text } from '@mantine/core';
import type { SubdagboardSelectorJson } from '@microquant/contracts/shared/dagboard';
import type { ValueMapJson } from '@microquant/contracts/shared/wire_types';
import { toWireTypesValue } from '@microquant/model/core/utils/converters/wire-types-value-converter';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';

import useLayoutStore from '../../../../../core/hooks/useLayoutStore.ts';
import { split } from '../../../../../core/utils/string-utils.ts';
import { NoDagboardFound } from '../../../NoDagboardFound.tsx';
import SubdashboardDataLoader from '../SubdashboardDataLoader.tsx';
import SubdagboardHorizontal from './SubdagboardHorizontal.tsx';
import SubdagboardVertical from './SubdagboardVertical.tsx';

interface SubdagboardDesktopWrapperProps {
  rootDashboardId: string;
  selector: SubdagboardSelectorJson;
  selectorOutput: NamedVariable[] | undefined;
  index: number;
  /** The selector has no result, and won't get one from the run that ended */
  noResult?: boolean;
  children: ReactNode;
}

const SubdagboardDesktopWrapper = ({
  rootDashboardId,
  selector,
  selectorOutput,
  index: i,
  noResult = false,
  children,
}: SubdagboardDesktopWrapperProps) => {
  // ** global state ** //
  const isViewMode = useLayoutStore((s) => s.dashboardEditMode === undefined);

  // ** local state ** //

  // ** local vars ** //

  // ** handlers ** //
  const targetOutput = selectorOutput?.find((v) => v.name === '_target');
  const targetOutputValue = targetOutput?.value as string | undefined;
  const targetSegments = targetOutputValue?.split('/').map((s) => s.trim());
  const [targetOrgAndBucket, targetId] = targetSegments ?? [];
  const [targetOrg, targetBucket] = targetOrgAndBucket
    ? split(targetOrgAndBucket, '.', 2)
    : [];
  const selectorHasValidTarget = !!targetId && !!targetBucket && !!targetOrg;

  const targetValues = useMemo(
    () => selectorOutput?.filter((v) => v.name !== '_target'),
    [selectorOutput]
  );

  const convertedTargetValues: Record<string, ValueMapJson> = useMemo(
    () => ({
      '-1': {
        items: targetValues?.map((v) => {
          return {
            name: v.name,
            value: toWireTypesValue(v),
          };
        }),
      },
    }),
    [targetValues]
  );

  // The subdagboard the selector picked, or a line saying there's none when the run that ended gave
  // the selector no result, beside the root dagboard and its error
  const side = noResult ? (
    <Center h="100%" w="100%" p="md">
      <Text c="dimmed">{t('No results yet')}</Text>
    </Center>
  ) : selectorHasValidTarget ? (
    <SubdashboardDataLoader
      org={targetOrg}
      dashboardId={targetId}
      bucket={targetBucket}
      outputFixtures={convertedTargetValues}
      isSubdagboard={true}
    />
  ) : (
    <NoDagboardFound
      org={targetOrg}
      bucket={targetBucket}
      dashboardId={targetId}
    />
  );

  switch (selector.subdagboardPosition) {
    case 'SUBDAGBOARD_TOP':
      return (
        <SubdagboardVertical
          hideTop={!isViewMode}
          top={side}
          bottom={children}
          rootDashboardId={rootDashboardId}
          index={i}
        />
      );
    case 'SUBDAGBOARD_BOTTOM':
      return (
        <SubdagboardVertical
          hideBottom={!isViewMode}
          top={children}
          bottom={side}
          rootDashboardId={rootDashboardId}
          index={i}
        />
      );
    case 'SUBDAGBOARD_LEFT':
      return (
        <SubdagboardHorizontal
          hideLeft={!isViewMode}
          left={side}
          right={children}
          rootDashboardId={rootDashboardId}
          index={i}
        />
      );
    case 'SUBDAGBOARD_RIGHT':
      return (
        <SubdagboardHorizontal
          hideRight={!isViewMode}
          left={children}
          right={side}
          rootDashboardId={rootDashboardId}
          index={i}
        />
      );

    // The dagboard alone, as for no position, a modal one, which the settings don't offer, or one
    // this version doesn't know
    case 'SUBDAGBOARD_NONE':
    default:
      return children;
  }
};

export default memo(SubdagboardDesktopWrapper);
