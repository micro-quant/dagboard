import { t } from '@microquant/model/core/i18n/locale';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { notifyError } from '@microquant/ui-kit/core/utils/notification-utils.tsx';

import { rejectionMessage } from '../../core/backend/errors.ts';
import type { Scope } from '../../core/tenant/scope.ts';
import { saveFixture } from '../../functions/input-fixture-cache/utils/input-fixture-db-api.ts';
import { functionNameToInfo } from '../../functions/utils/fn-utils.ts';

interface ViewFunctionNodeCodeProps {
  node: NodeType;
  nodeInputValues: NamedVariable[];
  scope: Scope;
}

export const viewFunctionNodeCodeWithInputs = async ({
  node,
  nodeInputValues,
  scope,
}: ViewFunctionNodeCodeProps) => {
  if (node.type !== 'function') return;

  const page = scope.links.function(
    functionNameToInfo(node.functionId, scope)
  );
  // The inputs go to the page through the browser's storage. Where it refuses them, as when it's
  // full, the page opens all the same, with the brick's own inputs, and the app says why.
  let hash: string;
  try {
    hash = await saveFixture(node.functionId, nodeInputValues);
  } catch (reason) {
    open(page, '_blank');
    notifyError(
      t("The brick's page opened without the node's inputs"),
      await rejectionMessage(reason)
    );
    return;
  }

  open(`${page}?loadData=${hash}`, '_blank');
};
