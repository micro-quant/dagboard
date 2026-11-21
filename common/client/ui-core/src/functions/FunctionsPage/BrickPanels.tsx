import { t } from '@microquant/model/core/i18n/locale';
import Panel from '@microquant/ui-kit/core/common/resizable-panels/Panel.tsx';
import PanelGroup from '@microquant/ui-kit/core/common/resizable-panels/PanelGroup.tsx';
import PanelResizeHandle from '@microquant/ui-kit/core/common/resizable-panels/PanelResizeHandle.tsx';

import { CodePanel } from '../components/CodePanel.tsx';
import { ConsolePanel } from '../components/ConsolePanel.tsx';
import { RunSection } from '../components/RunSection.tsx';
import { between } from '../components/stacked-panels.ts';
import { SuggestedCodePanel } from '../components/SuggestedCodePanel.tsx';
import type { BrickPage } from './useBrickPage.ts';

/**
 * The brick page's panels: the code, the suggested code while it's open, the run section, and the
 * console under them, with the handles that resize them. On a phone the first three stack.
 */
export function BrickPanels({
  functionId,
  page,
}: {
  functionId: string;
  page: BrickPage;
}) {
  const {
    fnInfo,
    readOnly,
    hasSave,
    hasAssistant,
    suggestCodeLabel,
    functionNode,
    setFunctionNode,
    editedOf,
    isWaitingToValidate,
    setIsWaitingToValidate,
    setCodeHasError,
    onShare,
    monacoEditorRef,
    consoleLogs,
    consoleStatus,
    clearConsole,
    editorDocument,
    signature,
    namedValues,
    setNamedValues,
    inputErrors,
    validateField,
    onValidationChange,
    languages,
    fnEnvironment,
    fnLanguage,
    onLanguageChange,
    runs,
    description,
    suggestions,
    suggestCode,
    save,
    run,
    deleteBtnState,
    saves,
    remove,
    isDeleting,
    stacked,
  } = page;

  return (
    <PanelGroup direction="vertical" groupId="function-page-root-panel">
      <Panel order={1} panelId="top-level-panel" defaultSize={75}>
        <PanelGroup
          direction={stacked ? 'vertical' : 'horizontal'}
          groupId="function-page-top-level-panel"
        >
          <CodePanel
            stacked={stacked}
            languages={languages}
            language={fnLanguage}
            onLanguageChange={onLanguageChange}
            suggestCode={
              hasAssistant
                ? {
                    label: suggestCodeLabel,
                    disabled: suggestCode.isDisabled,
                    onOpen: () => {
                      suggestions.toggle({ action: 'open', panelState: {} });
                    },
                  }
                : undefined
            }
            isWaitingToValidate={isWaitingToValidate}
            editorRef={monacoEditorRef}
            code={functionNode.code!}
            editorId={`${fnEnvironment}/${fnInfo.name}`}
            document={editorDocument}
            readOnly={readOnly}
            isLoading={fnEnvironment === null}
            onCodeChange={(code) => {
              setFunctionNode((old) => ({ ...old!, code }));
            }}
            setCodeHasError={(bool) => {
              setCodeHasError(bool);
            }}
            setIsWaitingToValidate={setIsWaitingToValidate}
            onCodeValid={description.describe}
          />

          <PanelResizeHandle
            label={
              suggestions.panel
                ? t('Resize the code and the suggested code')
                : t('Resize the code and the inputs')
            }
            {...between(stacked, 'code-panel', 'side-panel')}
          />

          {!!suggestions.panel && (
            <SuggestedCodePanel
              stacked={stacked}
              panel={suggestions.panel}
              language={fnLanguage}
              isFetching={suggestions.isFetching}
              onApply={suggestions.apply}
              onPrompt={suggestions.suggest}
              onClose={() => {
                suggestions.toggle({ action: 'close' });
              }}
            />
          )}

          <RunSection
            buttons={{
              namedValues,
              runBtnState: run,
              handleRun: runs.run,
              isComputing: runs.isComputing,
              handleAbort: runs.abort,
              fnId: functionId,
              isSaving: saves.isSaving,
              ...(hasSave && { saveBtnState: save }),
              handleSave: saves.openSaveModal,
              isDeleting,
              deleteBtnState,
              handleDelete: remove,
              handleShare: onShare,
            }}
            inputsOf={editedOf}
            inputs={{
              namedValues,
              setNamedValues,
              errorsMap: inputErrors,
              validateField,
              onFieldValidationChange: onValidationChange,
            }}
            outputs={{
              outputs: signature.outputs,
              results: runs.testResults,
              isComputing: runs.isComputing,
              isPreview: runs.previewCode !== null,
            }}
          />
        </PanelGroup>
      </Panel>
      <PanelResizeHandle
        label={t('Resize the console')}
        orientation="horizontal"
        adjacentPanelIds={{
          top: 'top-level-panel',
          bottom: 'console-panel',
        }}
      />

      <ConsolePanel
        logs={consoleLogs}
        status={consoleStatus}
        isRunning={runs.isComputing}
        onClear={clearConsole}
        onGoTo={(line, column) =>
          monacoEditorRef.current?.setCursorPosition(line, column)
        }
      />
    </PanelGroup>
  );
}
