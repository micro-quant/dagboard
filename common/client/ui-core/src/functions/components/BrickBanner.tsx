import { Suspense, type ReactNode } from 'react';
import { Box, Flex } from '@mantine/core';
import type { Source } from '@microquant/contracts/sources';

import { lazyPart } from '../../core/common/lazy-part.tsx';
import { PinnedBrickBanner } from '../../core/sources/PinnedBrickBanner.tsx';
import { ReadOnlySourceBanner } from '../../core/sources/ReadOnlySourceBanner.tsx';
import type { FunctionInfo } from '../utils/fn-utils.ts';

// The banner of a brick changed elsewhere under unsaved edits, which the first load leaves out
const ChangedElsewhereBanner = lazyPart(async () => ({
  default: (await import('./ChangedElsewhereBanner.tsx')).ChangedElsewhereBanner,
}));

/**
 * The brick page, under the banner its brick needs, if any. A read-only source's brick opens
 * read-only: its banner copies its code, to paste by hand, and so does a pinned brick, whose
 * banner names its commit. A brick whose stored code changed elsewhere under unsaved edits says
 * so over its page.
 */
export function WithBrickBanner({
  functionId,
  fnInfo,
  code,
  pinned,
  readOnlySource,
  changedElsewhere,
  onLoadChanged,
  onKeepEdits,
  children,
}: {
  functionId: string;
  fnInfo: FunctionInfo;
  /** The editor's code, which a read-only brick's banner copies */
  code: string;
  pinned: boolean;
  readOnlySource: Source | undefined;
  changedElsewhere: boolean;
  /** Replaces the edits with the stored brick */
  onLoadChanged: () => void;
  /** Keeps the edits, which a save writes over the stored brick */
  onKeepEdits: () => void;
  children: ReactNode;
}) {
  return (
    <UnderBanner
      banner={
        pinned ? (
          <PinnedBrickBanner brick={functionId} code={code} />
        ) : readOnlySource ? (
          <ReadOnlySourceBanner
            source={readOnlySource}
            org={fnInfo.org}
            copied={{ kind: 'brick', name: fnInfo.name, code }}
          />
        ) : changedElsewhere ? (
          <Suspense>
            <ChangedElsewhereBanner onLoad={onLoadChanged} onKeep={onKeepEdits} />
          </Suspense>
        ) : null
      }
    >
      {children}
    </UnderBanner>
  );
}

/**
 * The page under a banner, which takes the height it needs and leaves the page the rest, or the
 * page alone, with the whole height, for no banner. The page keeps its place in the tree either
 * way, so a banner that shows or goes, as when the workspace's sources load after the page, doesn't
 * mount the page and its editor again.
 */
function UnderBanner({
  banner,
  children,
}: {
  banner: ReactNode;
  children: ReactNode;
}) {
  return (
    <Flex direction="column" h="100%">
      {banner}
      <Box flex={1} mih={0}>
        {children}
      </Box>
    </Flex>
  );
}
