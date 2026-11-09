import { Flex, Stack } from '@mantine/core';
import type { FunctionInfoJson } from '@microquant/contracts/shared/faasd';
import { ResizablePanelProvider } from '@microquant/ui-kit/core/common/resizable-panels/store/ResizablePanelProvider.tsx';
import { useSearch } from '@tanstack/react-router';

import { ShareTabDialog } from '../dashboards/toolbar/ShareTabDialog.tsx';
import { isNewBrickKind, type NewBrickKind } from './brick-draft.ts';
import { WithBrickBanner } from './components/BrickBanner.tsx';
import { BrickBar } from './components/BrickBar.tsx';
import useFunctionInfo from './hooks/useFunctionInfo.ts';
import { BrickPanels } from './FunctionsPage/BrickPanels.tsx';
import { useBrickPage } from './FunctionsPage/useBrickPage.ts';

/**
 * A function's page. The edition's route gives it the function's id, empty for a new function. On a
 * page whose navbar takes the header's place, its top bar has its name.
 */
export default function FunctionsPage({ functionId }: { functionId: string }) {
  // global state
  const { loadData, kind } = useSearch({ strict: false });
  const { data: functionInfo } = useFunctionInfo(functionId);

  return (
    <Flex direction="column" h="100%">
      <BrickBar functionId={functionId} metadata={functionInfo?.metadata} />
      <Stack flex="1 1 0" mih={0} p="md">
        <ResizablePanelProvider>
          <FunctionsPageContent
            functionId={functionId}
            functionInfo={functionInfo!}
            loadDataHash={loadData}
            startKind={isNewBrickKind(kind) ? kind : undefined}
          />
        </ResizablePanelProvider>
      </Stack>
    </Flex>
  );
}

/**
 * The brick page's content: its banner, around the panels, and the share dialog of a saved brick
 * whose edition has a share tab. {@link useBrickPage} holds the page's state.
 */
function FunctionsPageContent({
  functionId,
  functionInfo,
  loadDataHash,
  startKind,
}: {
  functionId: string;
  functionInfo: FunctionInfoJson;
  loadDataHash: string | undefined;
  /** The kind of brick a new brick's URL starts it as, else a Logic Brick. */
  startKind: NewBrickKind | undefined;
}) {
  const page = useBrickPage({ functionId, functionInfo, loadDataHash, startKind });
  const {
    fnInfo,
    functionNode,
    pinned,
    readOnlySource,
    changedElsewhere,
    loadChanged,
    keepEdits,
    onShare,
    sharing,
    setSharing,
  } = page;

  return (
    <>
      <WithBrickBanner
        functionId={functionId}
        fnInfo={fnInfo}
        code={functionNode?.code ?? ''}
        pinned={pinned}
        readOnlySource={readOnlySource}
        changedElsewhere={changedElsewhere !== undefined}
        onLoadChanged={loadChanged}
        onKeepEdits={keepEdits}
      >
        <BrickPanels functionId={functionId} page={page} />
      </WithBrickBanner>
      {onShare && (
        <ShareTabDialog
          title={fnInfo.name}
          org={fnInfo.org}
          bucket={fnInfo.bucket}
          item={{ kind: 'brick', title: fnInfo.name }}
          opened={sharing}
          onClose={() => setSharing(false)}
        />
      )}
    </>
  );
}
