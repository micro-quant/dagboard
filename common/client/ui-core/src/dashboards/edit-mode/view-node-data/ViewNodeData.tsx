import { t } from '@microquant/model/core/i18n/locale';
import { useState } from 'react';
import { Stack } from '@mantine/core';
import type {
  ErrorOrNamedVariableWithValues,
  NodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import Panel from '@microquant/ui-kit/core/common/resizable-panels/Panel.tsx';
import PanelGroup from '@microquant/ui-kit/core/common/resizable-panels/PanelGroup.tsx';
import PanelResizeHandle from '@microquant/ui-kit/core/common/resizable-panels/PanelResizeHandle.tsx';
import { ResizablePanelProvider } from '@microquant/ui-kit/core/common/resizable-panels/store/ResizablePanelProvider.tsx';
import CustomButton from '@microquant/ui-kit/core/custom/CustomButton.tsx';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { EXECUTE_ICON } from '@microquant/ui-kit/core/utils/constants.ts';
import { notifyError } from '@microquant/ui-kit/core/utils/notification-utils.tsx';

import { useBackend } from '../../../core/backend/BackendProvider.tsx';
import { computeSingleNode } from '../../providers/DagboardProvider/utils/computeSingleNode.ts';
import { NodeDataInputs } from './components/NodeDataInputs.tsx';
import { NodeDataOutputs } from './components/NodeDataOutputs.tsx';

interface ViewNodeDataProps {
  nodeId: number;
  node: NodeType;
  inputs: ErrorOrNamedVariableWithValues | undefined;
  outputs: ErrorOrNamedVariableWithValues | undefined;
}

export const ViewNodeData = ({
  nodeId,
  node,
  inputs: initInputs,
  outputs: initOutputs,
}: ViewNodeDataProps) => {
  // ** global state ** //
  const { dagCompute } = useBackend();

  // ** local state ** //
  const [inputs, setInputs] = useState<
    ErrorOrNamedVariableWithValues | undefined
  >(initInputs);

  const [outputs, setOutputs] = useState<
    ErrorOrNamedVariableWithValues | undefined
  >(initOutputs);

  const [isComputing, setIsComputing] = useState(false);

  // ** local vars ** //
  const isFunction = false;
  // node.type === 'function';

  const panelIdBase = isFunction
    ? 'node-debugger-function'
    : 'node-debugger-widget';

  const inputPanelId = panelIdBase + '-inputs';
  const codePanelId = panelIdBase + '-code';
  const outputPanelId = panelIdBase + '-outputs';

  // ** handlers ** //
  const handleInputChange = (fieldName: string, value: unknown) => {
    if (inputs) {
      const updatedInputs = {
        ...inputs,
        values: inputs.values.map((v) =>
          v.name === fieldName ? { ...v, value } : v
        ),
      } as ErrorOrNamedVariableWithValues;
      setInputs(updatedInputs);
    }
  };

  return (
    <Stack pos="absolute" inset={0} p="xs">
      {node.type === 'function' && (
        <CustomButton
          loading={isComputing}
          onClick={() => {
            setIsComputing(true);

            computeSingleNode({ dagCompute, node, nodeId, inputs })
              .then(({ results }) => {
                if (results) {
                  setOutputs(results);
                }
              })
              .catch((error) => {
                notifyError(t("Couldn't compute the node"), error.message);
              })
              .finally(() => setIsComputing(false));
          }}
          leftSection={<CustomIconWrapper icon={EXECUTE_ICON} />}
          style={{ alignSelf: 'flex-end' }}
        >
          {t('Run')}
        </CustomButton>
      )}
      <ResizablePanelProvider>
        <PanelGroup direction="horizontal" groupId={panelIdBase + '-root'}>
          <Panel
            // Under the dialog's level 2 title
            titleOrder={3}
            title={inputs?.values ? t('Inputs ({count})', { count: inputs.values.length }) : t('Inputs')}
            order={1}
            panelId={inputPanelId}
            defaultSize={isFunction ? 25 : 50}
            withScrollArea
          >
            <NodeDataInputs
              node={node}
              currentInputs={inputs}
              onInputChange={handleInputChange}
              initInputs={initInputs}
            />
          </Panel>

          <PanelResizeHandle
            label={
              isFunction
                ? t('Resize the inputs and the code')
                : t('Resize the inputs and the outputs')
            }
            alwaysShow
            orientation="vertical"
            adjacentPanelIds={{
              left: inputPanelId,
              right: isFunction ? codePanelId : outputPanelId,
            }}
          />

          {isFunction && (
            <>
              <Panel
                titleOrder={3}
                title={t('Code')}
                order={2}
                panelId={codePanelId}
                defaultSize={50}
              >
                {t('Code Editor')}
              </Panel>

              <PanelResizeHandle
                label={t('Resize the code and the outputs')}
                alwaysShow
                orientation="vertical"
                adjacentPanelIds={{
                  left: codePanelId,
                  right: outputPanelId,
                }}
              />
            </>
          )}

          <Panel
            titleOrder={3}
            title={outputs?.values ? t('Outputs ({count})', { count: outputs.values.length }) : t('Outputs')}
            order={3}
            panelId={outputPanelId}
            defaultSize={isFunction ? 25 : 50}
            withScrollArea
          >
            <NodeDataOutputs node={node} outputs={outputs} />
          </Panel>
        </PanelGroup>
      </ResizablePanelProvider>
    </Stack>
  );
};
