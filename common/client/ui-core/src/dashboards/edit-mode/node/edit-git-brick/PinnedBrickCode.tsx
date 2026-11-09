// A pinned brick's code from a dagboard: a git library's brick at a commit, which never
// changes in place, opens read-only over the dagboard rather than as an editable page, with the
// pinned brick's banner, which copies its code and, in edit mode, opens Edit this brick. Its
// page, with the node's inputs, opens from here too, read-only as well.
import { t } from '@microquant/model/core/i18n/locale';
import { useLayoutEffect, useRef } from 'react';
import { Box, Button, Group, Stack } from '@mantine/core';
import { modals } from '@mantine/modals';
import { gitReference } from '@microquant/contracts/sources';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';

import { PinnedBrickBanner } from '../../../../core/sources/PinnedBrickBanner.tsx';
import { useScope } from '../../../../core/tenant/TenantProvider.tsx';
import MonacoEditor from '../../../../functions/components/editor/MonacoEditor.tsx';
import useFunctionInfo from '../../../../functions/hooks/useFunctionInfo.ts';
import { runtimeName } from '../../../../functions/utils/fn-utils.ts';
import { viewFunctionNodeCodeWithInputs } from '../../../utils/viewFunctionNodeCodeWithInputs.ts';

const PINNED_BRICK_CODE_MODAL_ID = 'pinned-brick-code';

function PinnedBrickCode({
  node,
  nodeInputValues,
  onEdit,
  onClose,
}: {
  /** A function node whose brick is pinned, `<repo>@<commit>/<module.path>`. */
  node: Extract<NodeType, { type: 'function' }>;
  nodeInputValues: NamedVariable[];
  onEdit?: () => void;
  onClose: () => void;
}) {
  const scope = useScope();
  const { data: info } = useFunctionInfo(node.functionId);
  const git = gitReference(node.functionId)!;
  const runtime = runtimeName(info?.metadata?.runtimeEnvId);
  // The app's modals share one, whose scroll stays where the node editor was scrolled to reach its
  // Code: the code opens at the modal's top instead, rather than with its banner cut off
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const modal = ref.current?.closest('[role="dialog"]');
    for (
      let at = ref.current?.parentElement;
      at && modal?.contains(at);
      at = at.parentElement
    ) {
      at.scrollTop = 0;
    }
  }, []);

  return (
    <Stack ref={ref} data-testid="pinned-brick-code">
      <PinnedBrickBanner
        brick={node.functionId}
        code={info?.code ?? ''}
        {...(onEdit && { onEdit })}
      />
      <Box h={360}>
        <MonacoEditor
          code={info?.code ?? ''}
          functionId={
            runtime === undefined ? node.functionId : `${runtime}/${git.path}`
          }
          isLoading={info === undefined}
          readOnly
          onCodeChange={() => {}}
        />
      </Box>
      <Group justify="space-between">
        <Button
          variant="default"
          onClick={() =>
            void viewFunctionNodeCodeWithInputs({
              node,
              nodeInputValues,
              scope,
            })
          }
        >
          {t('Open its page')}
        </Button>
        <Button variant="default" onClick={onClose}>
          {t('Close')}
        </Button>
      </Group>
    </Stack>
  );
}

/**
 * Opens a pinned brick's code over the dagboard. `edit`, given in edit mode, closes it, and every
 * other modal, and opens Edit this brick.
 */
export function openPinnedBrickCode(
  node: Extract<NodeType, { type: 'function' }>,
  nodeInputValues: NamedVariable[],
  edit?: () => void
) {
  const close = () => modals.close(PINNED_BRICK_CODE_MODAL_ID);
  modals.open({
    modalId: PINNED_BRICK_CODE_MODAL_ID,
    title: gitReference(node.functionId)!.path,
    size: 'xl',
    children: (
      <PinnedBrickCode
        node={node}
        nodeInputValues={nodeInputValues}
        onClose={close}
        {...(edit && {
          onEdit: () => {
            modals.closeAll();
            edit();
          },
        })}
      />
    ),
  });
}
