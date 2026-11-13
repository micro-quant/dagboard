import { t } from '@microquant/model/core/i18n/locale';
import { useCallback, useRef, useState } from 'react';
import type { FunctionInfoJson } from '@microquant/contracts/shared/faasd';
import type { ValueMapJson } from '@microquant/contracts/shared/wire_types';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { fromRunResults } from '@microquant/model/dashboards/utils/output-finder';
import { notifyError } from '@microquant/ui-kit/core/utils/notification-utils.tsx';
import { useQueryClient } from '@tanstack/react-query';

import { useBackend } from '../../core/backend/BackendProvider.tsx';
import { isUnimplementedRejection } from '../../core/backend/errors.ts';
import { pageLine, runLogs, type useConsoleLogs } from '../components/BrickConsole.tsx';
import { runtimeEnvironmentId } from '../utils/fn-utils.ts';
import { encodeInputs, type LastRun } from '../utils/last-run.ts';
import { errorLine, runFailedMessage } from '../utils/run-failure.ts';

/** What a run no longer the page's rejects with, before it's sent, to drop it. */
const STALE_RUN = new Error('The run is no longer the page’s');
/** Why the page stops a run it no longer shows, as a cancelled call's status. */
const STOPPED_RUN = { status: 499, error: { message: 'The brick page stopped the run' } };

/**
 * The brick page's runs of the editor's `code`, whose `outputs` its metadata declares, in the
 * runtime `fnEnvironment`, with what each says in the console through `log`: the results of the
 * last, and whether one is going.
 */
export function useBrickRun({
  functionId,
  code: editedCode,
  outputs,
  isCodeDirty,
  fnEnvironment,
  log,
}: {
  functionId: string;
  code: string | undefined;
  /** The outputs as the code that runs declares them */
  outputs: NonNullable<FunctionInfoJson['metadata']>['outputs'];
  /**
   * Whether the editor's code differs from the stored brick's, or undefined until the page has read
   * the stored brick, as just after a new brick's first save: a run then asks the store
   */
  isCodeDirty: boolean | undefined;
  fnEnvironment: string | null;
  log: ReturnType<typeof useConsoleLogs>['log'];
}) {
  const { functionCatalog } = useBackend();
  const queryClient = useQueryClient();
  const [testResults, setTestResults] = useState<NamedVariable[]>([]);
  const [isComputing, setIsComputing] = useState(false);
  // The editor's code is described as it changes, and Run runs it saved or not, unless the
  // backend can't yet: then Run needs the brick saved, as before
  const [canRunUnsaved, setCanRunUnsaved] = useState(true);
  // The code of the last run, when it wasn't saved, for the outputs' badge
  const [previewCode, setPreviewCode] = useState<string | null>(null);
  // The code and inputs of the last run that came back, which a save runs again unless they're
  // what it saves
  const lastRunRef = useRef<LastRun | null>(null);

  const abortController = useRef(new AbortController());
  // The page's runs, counted: an answer that comes once another run started, or once the page
  // went to another brick, isn't the page's any longer, and is dropped
  const runSeq = useRef(0);
  // Drops the answers of the runs started so far, and stops the one going, if any
  const stopRuns = () => {
    runSeq.current += 1;
    abortController.current.abort(STOPPED_RUN);
    abortController.current = new AbortController();
  };

  // Runs the editor's code: the saved brick when the code is saved, and the code as it is when it
  // isn't. A save that runs the brick says it's saved, before the page knows. A saved brick
  // whose stored code changed elsewhere, as a folder's sync brings it in, before the page shows it,
  // runs the editor's code, as unsaved, and the page reads the stored brick again. A saved brick the
  // page hasn't read yet asks the store the same way, so a run just after a first save is the saved
  // brick's, not a preview.
  const run = useCallback(
    (values: NamedVariable[], { saved = false }: { saved?: boolean } = {}) => {
      const seq = ++runSeq.current;
      const isCurrent = () => seq === runSeq.current;
      setIsComputing(true);
      let valueMap: ValueMapJson | undefined;

      try {
        valueMap = encodeInputs(values);
      } catch (e) {
        console.error(e);
        setIsComputing(false);
        notifyError(t("Couldn't read the inputs"), (e as Error).message);
        return;
      }

      const code = editedCode ?? '';
      const dirty =
        !saved && canRunUnsaved && (functionId === '' || isCodeDirty === true);
      const startTime = new Date().getTime();
      const checked =
        dirty || saved || !canRunUnsaved
          ? Promise.resolve(false)
          : functionCatalog.get(functionId).then(
              (stored) =>
                stored != null &&
                stored.code?.replaceAll('\r\n', '\n') !==
                  code.replaceAll('\r\n', '\n'),
              () => false
            );

      const signal = abortController.current.signal;
      let unsaved = dirty;
      checked
        .then((storedChanged) => {
          if (!isCurrent()) throw STALE_RUN;
          unsaved = dirty || storedChanged;
          if (storedChanged) {
            void queryClient.invalidateQueries({
              queryKey: ['function', functionId],
            });
          }
          log(
            pageLine(
              storedChanged
                ? t('The saved Logic Brick changed elsewhere: executing the code in the editor (not saved)...')
                : unsaved
                  ? t('Executing code (not saved)...')
                  : t('Executing code...'),
              'info'
            )
          );
          return unsaved
            ? functionCatalog.runCode(
                {
                  runtimeEnvId: runtimeEnvironmentId(fnEnvironment!),
                  code,
                  functionId: functionId || undefined,
                },
                valueMap,
                signal
              )
            : functionCatalog.run(functionId, valueMap, signal);
        })
        .then((response) => {
          if (!isCurrent()) return;
          setPreviewCode(unsaved ? code : null);
          lastRunRef.current = { code, valueMap };
          if (response.logs != undefined) log(runLogs(response.logs));

          // A run that gives no results leaves none of the run before, as a failed call does
          let results: NamedVariable[] = [];
          if (response.outputs) {
            try {
              results = fromRunResults(
                response.outputs.items ?? [],
                outputs ?? []
              );
            } catch (e) {
              console.error(e);
              notifyError(t("Couldn't read the results"));
            }
          } else if (response.error) {
            const stacktrace = response.error.details?.['stacktrace'];
            // No line of the brick's code, as for a missing input, is no link to the code
            const line = errorLine(response.error.details?.['error_on_line']);
            if (stacktrace) {
              log({
                msg: stacktrace,
                type: 'stderr',
                line,
              });
            }
          } else {
            notifyError(t('No results returned'));
          }
          setTestResults(results);

          const ms = new Date().getTime() - startTime;
          // The console's line under a stack trace says it ended; the status says the brick raised
          const raised = response.outputs ? undefined : response.error;
          log({
            ...pageLine(t('Code execution complete ({ms}ms).', { ms }), 'info'),
            ...(raised && {
              status: raised.message
                ? t('Run failed: {error}', { error: raised.message })
                : t('Code execution failed ({ms}ms).', { ms }),
            }),
          });
          setIsComputing(false);
        })
        .catch(async (errResponse) => {
          if (!isCurrent()) return;
          setPreviewCode(null);
          lastRunRef.current = null;
          if (unsaved && (await isUnimplementedRejection(errResponse))) {
            // The backend runs saved bricks only, so Run waits for a save
            setCanRunUnsaved(false);
            log(
              pageLine(
                t('This backend runs saved code only: save the Logic Brick to run it.'),
                'warn'
              )
            );
          } else if (errResponse.status === 504) {
            log(
              pageLine(
                t('Code execution timed out, request took too long. ({ms}ms).', { ms: new Date().getTime() - startTime }),
                'stderr'
              )
            );
          } else if (errResponse.status === 499) {
            abortController.current = new AbortController();

            log(
              pageLine(
                t('Code execution aborted ({ms}ms).', { ms: new Date().getTime() - startTime }),
                'warn'
              )
            );
          } else {
            // The runtime's reason, such as an output it can't send
            const msg = await runFailedMessage(errResponse, new Date().getTime() - startTime);
            log(pageLine(msg, 'stderr'));
          }
          setTestResults([]);

          setIsComputing(false);
        });
    },
    [
      functionCatalog,
      queryClient,
      log,
      functionId,
      editedCode,
      outputs,
      canRunUnsaved,
      isCodeDirty,
      fnEnvironment,
    ]
  );

  const abort = useCallback(() => {
    abortController.current.abort({
      status: 499,
      error: {
        message: t('Computation aborted by user'),
      },
    });
    setIsComputing(false);
    log(pageLine(t('Computation aborted by user.'), 'stdout'));
  }, [log]);

  // Another brick starts with no run: the one going is stopped, and its answer dropped
  const reset = () => {
    stopRuns();
    setIsComputing(false);
    setTestResults([]);
    setPreviewCode(null);
    lastRunRef.current = null;
  };

  return {
    testResults,
    isComputing,
    canRunUnsaved,
    setCanRunUnsaved,
    previewCode,
    setPreviewCode,
    lastRunRef,
    run,
    abort,
    stopRuns,
    reset,
  };
}
