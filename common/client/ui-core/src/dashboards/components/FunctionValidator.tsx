import { t } from '@microquant/model/core/i18n/locale';
import { memo, useEffect, useMemo, useRef } from 'react';
import { outOfSyncNodes } from '@microquant/model/dashboards/utils/brick-api';
import CommonMultiErrorNotification from '@microquant/ui-kit/core/common/CommonMultiErrorNotification.tsx';
import { notifyError } from '@microquant/ui-kit/core/utils/notification-utils.tsx';

import { useScopeIfAny } from '../../core/tenant/TenantProvider.tsx';
import { missingFunctionMessage, removeOrgPrefix } from '../../functions/utils/fn-utils.ts';
import useAllFunctions from '../hooks/useAllFunctions.ts';
import useDashboardStore from '../hooks/useDashboardStore.ts';
import usePinnedBricks, { pinnedBricks } from '../hooks/usePinnedBricks.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';

/**
 * This component is responsible for checking if the function nodes in the dagboard are out of sync with the function in faasd,
 * with the brick API check that the monoserver and the library's checks run too. A git
 * brick pinned to a commit, which the function list leaves out, is checked by its own metadata.
 * This may be able to be moved to a hook.
 */
function FunctionValidator() {
  const hasNotified = useRef(false);
  // The libraries the edition names short, whose bricks' messages name them as a library's
  const shortLibraries = useScopeIfAny()?.shortLibraries;
  const allNodes = useDagboardContext((s) => s.nodesById);
  const setFunctionErrors = useDashboardStore(
    (state) => state.setFunctionErrors
  );
  const { data: allFunctions } = useAllFunctions();
  const pinnedIds = useMemo(() => pinnedBricks(allNodes), [allNodes]);
  const pinned = usePinnedBricks(pinnedIds);
  // A dagboard from outside brings its own bricks, which the workspace doesn't have yet
  const locked = useDagboardContext((s) => s.locked);

  useEffect(() => {
    if (!allFunctions || !pinned || locked) return;

    const newFunctionErrors: Record<string, string> = {};
    const missing: Record<string, true> = {};
    const errorMessages: string[] = [];

    Object.entries(
      outOfSyncNodes(allNodes, { ...allFunctions.items, ...pinned })
    ).forEach(([nodeId, sync]) => {
      const errMsg =
        sync.kind === 'missing'
          ? missingFunctionMessage(sync.functionId, { shortLibraries })
          : t('Logic Brick "{name}" {changed, select, inputs {inputs} other {outputs}} have changed', {
              name: removeOrgPrefix(sync.functionId),
              changed: sync.changes.inputs.length > 0 ? 'inputs' : 'outputs',
            });
      newFunctionErrors[nodeId] = errMsg;
      if (sync.kind === 'missing') missing[nodeId] = true;
      errorMessages.push(errMsg);
    });

    setFunctionErrors(newFunctionErrors, missing);
    if (errorMessages.length > 0 && !hasNotified.current) {
      hasNotified.current = true;
      notifyError(
        t('Logic Brick validation'),
        <CommonMultiErrorNotification errors={errorMessages} />
      );
    }
  }, [allNodes, allFunctions, pinned, setFunctionErrors, locked, shortLibraries]);

  return null;
}

export default memo(FunctionValidator);
