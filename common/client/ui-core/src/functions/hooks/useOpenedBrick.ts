import { t } from '@microquant/model/core/i18n/locale';
import type { FunctionInfoJson } from '@microquant/contracts/shared/faasd';
import { gitReference, type Source } from '@microquant/contracts/sources';

import { useProvideAssistantPage } from '../../core/ai-assistant/store/useAssistantPageStore.ts';
import { useInitializedLayoutStore } from '../../core/hooks/useLayoutStore.ts';
import {
  mayAllowAgain,
  sourceOfBucket,
  useWorkspaceSources,
} from '../../core/sources/workspace-sources.ts';
import { useScope } from '../../core/tenant/TenantProvider.tsx';
import { useTipSetTrigger } from '../../core/tips/useTipsStore.ts';
import type { NewBrickKind } from '../brick-draft.ts';
import {
  brickKindOf,
  functionNameToInfo,
  type FunctionInfo,
} from '../utils/fn-utils.ts';

/** The brick a page opens: where it is, and whether the page may change it there. */
export interface OpenedBrick {
  fnInfo: FunctionInfo;
  /** The source of a source's brick, once the sources are read, where the app may not write to it */
  readOnlySource: Source | undefined;
  /** A git library's brick pinned to a commit, whose code never changes in place */
  pinned: boolean;
  /** Neither saves anything where it is, so its page has no Save, and no Delete or suggested code */
  readOnly: boolean;
  /**
   * Whether its page offers Save: not where it's read-only, nor on a source's brick while the
   * sources are read, since a read-only source's Save would go again a moment later, with the
   * keyboard's focus if it was on it
   */
  hasSave: boolean;
  /** A Link Brick, saved or new, as its metadata or its URL's kind says */
  isLinkBrick: boolean;
}

/**
 * The brick of the page for `functionId`, empty for a new brick, which `startKind` starts as, and
 * what the shell shows of the page: its title and search, the first-use tips' set for the first
 * brick the user opens, and the brick the assistant's questions are about, once it has a name.
 */
export function useOpenedBrick(
  functionId: string,
  functionInfo: FunctionInfoJson,
  startKind: NewBrickKind | undefined
): OpenedBrick {
  const scope = useScope();
  const fnInfo: FunctionInfo =
    functionId === ''
      ? {
          name: '',
          org: scope.rootOrg,
          bucket: scope.privateBucket,
          type: 'private',
        }
      : functionNameToInfo(functionId, scope);

  const { data: listed, isPending, fetchStatus } = useWorkspaceSources();
  const brickSource =
    fnInfo.type === 'source'
      ? sourceOfBucket(fnInfo.bucket, listed?.sources)
      : undefined;
  const readOnlySource =
    brickSource !== undefined &&
    !brickSource.status.writable &&
    !mayAllowAgain(brickSource)
      ? brickSource
      : undefined;
  const pinned = gitReference(functionId) !== undefined;
  const readOnly = readOnlySource !== undefined || pinned;
  const sourcesUnread =
    fnInfo.type === 'source' && isPending && fetchStatus !== 'idle';
  const hasSave = !readOnly && !sourcesUnread;

  const isLinkBrick =
    (fnInfo.name === ''
      ? startKind
      : brickKindOf(functionInfo?.metadata)) === 'link';

  useInitializedLayoutStore(
    {
      pageTitle:
        fnInfo.name !== ''
          ? fnInfo.name
          : startKind === 'link'
            ? t('Untitled Link Brick')
            : t('Untitled Logic Brick'),
      // A Link Brick's page is Link Bricks' in the search, a new one's too
      spotlightSearchType: isLinkBrick ? 'links' : 'functions',
    },
    ['pageTitle']
  );
  useTipSetTrigger('brick-editor');
  useProvideAssistantPage(
    fnInfo.name === ''
      ? undefined
      : {
          kind: 'brick',
          path: `${fnInfo.bucket}/${fnInfo.name}`,
          title: fnInfo.name,
        }
  );

  return { fnInfo, readOnlySource, pinned, readOnly, hasSave, isLinkBrick };
}
