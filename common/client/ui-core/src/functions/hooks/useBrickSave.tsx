import { t } from '@microquant/model/core/i18n/locale';
import { useCallback, useRef, type RefObject } from 'react';
import { modals } from '@mantine/modals';
import type { FunctionInfoJson } from '@microquant/contracts/shared/faasd';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { notifyError } from '@microquant/ui-kit/core/utils/notification-utils.tsx';

import { useBackend } from '../../core/backend/BackendProvider.tsx';
import { isStorageFull, storageFullMessage } from '../../core/backend/errors.ts';
import type useAppRouter from '../../core/hooks/useAppRouter.tsx';
import type { SavePicker } from '../../core/layouts/main-layout/ShellSlots.tsx';
import { useScope } from '../../core/tenant/TenantProvider.tsx';
import { pageLine, type useConsoleLogs } from '../components/BrickConsole.tsx';
import SaveFunctionForm from '../components/SaveFunctionForm.tsx';
import { brickExists, isAlreadyExists } from '../utils/brick-exists.ts';
import { functionIdOf, type FunctionInfo } from '../utils/fn-utils.ts';
import { runsOnSave, type LastRun } from '../utils/last-run.ts';
import type { EditedBrick } from './useEditedBrick.ts';
import useFunctionSaver, { BrickChangedElsewhere } from './useFunctionSaver.ts';

/**
 * The brick page's saves of the editor's `code`, which say how they went in the console through
 * `log`, and run the brick again with `namedValues` unless its last run was of what they save.
 */
export function useBrickSave({
  functionId,
  functionInfo,
  fnInfo,
  fnEnvironment,
  runtimePicker,
  code: editedCode,
  setFunctionNode,
  setPreviewCode,
  log,
  navigateTo,
  lastRunRef,
  namedValues,
  runDisabled,
  run,
}: {
  functionId: string;
  functionInfo: FunctionInfoJson;
  fnInfo: FunctionInfo;
  fnEnvironment: string | null;
  runtimePicker: SavePicker | undefined;
  code: string | undefined;
  setFunctionNode: EditedBrick['setEdited'];
  setPreviewCode: (update: (previewed: string | null) => string | null) => void;
  log: ReturnType<typeof useConsoleLogs>['log'];
  navigateTo: ReturnType<typeof useAppRouter>['push'];
  lastRunRef: RefObject<LastRun | null>;
  namedValues: NamedVariable[];
  runDisabled: boolean;
  run: (values: NamedVariable[], options: { saved: boolean }) => void;
}) {
  const scope = useScope();
  const { functionCatalog } = useBackend();
  const { mutateAsync: saveFunction, isPending: isSaving } = useFunctionSaver();
  // The brick a save moves the page to, under its new name, which keeps the save's run and console
  const savedTo = useRef<string | null>(null);

  // The type and id a save under the name, in the bucket, gives the brick
  const savedAs = useCallback(
    (org: string, bucket: string, fnPath: string) => {
      // A source's brick is saved in its source
      const type: FunctionInfo['type'] =
        fnInfo.type === 'source' && org === fnInfo.org && bucket === fnInfo.bucket
          ? 'source'
          : bucket === scope.privateBucket
            ? 'private'
            : 'temporary';
      return { type, id: functionIdOf({ type, org, bucket, name: fnPath }, scope) };
    },
    [fnInfo.bucket, fnInfo.org, fnInfo.type, scope]
  );

  // A save that makes a new brick, under another name or in another bucket, or a library brick's
  // copy, replaces a brick with its name only once the user chose to in the save dialog: its save
  // refuses otherwise, as one may have been saved there since the dialog asked
  const save = useCallback(
    (
      runtimeOrgAndEnv: string,
      org: string,
      bucket: string,
      fnPath: string,
      code: string,
      replace = false
    ) => {
      const startTime = new Date().getTime();
      log(pageLine(t('Saving Logic Brick...'), 'info'));

      const { type, id: fnId } = savedAs(org, bucket, fnPath);

      saveFunction({
        functionId: fnId,
        code,
        runtimeOrgAndEnv,
        disallowOverwrite: fnId !== functionId && !replace,
        // A save in place refuses where the stored brick changed since the page read it
        ...(fnId === functionId &&
          functionId !== '' &&
          functionInfo.code !== undefined && { parentCode: functionInfo.code }),
      })
        .then((metadata) => {
          setFunctionNode((old) => ({
            ...old!,
            code: code!,
            metadata,
          }));
          // The results now come from saved code
          setPreviewCode((previewed) =>
            previewed === code ? null : previewed
          );
          if (fnId != functionId) {
            savedTo.current = fnId;
            // A new brick's first save takes the place of its page, so Back doesn't open a blank one
            navigateTo(
              `${scope.links.function({
                org,
                bucket,
                name: fnPath,
                type,
              })}?f`,
              { replace: functionId === '' }
            );
          }

          log(
            pageLine(
              t('Save successful ({ms}ms).', { ms: new Date().getTime() - startTime }),
              'info'
            )
          );

          if (
            runsOnSave({
              lastRun: lastRunRef.current,
              code,
              values: namedValues,
              isNew: fnId !== functionId,
              runDisabled,
            })
          ) {
            run(namedValues, { saved: true });
          }
        })
        .catch(async (errResponse) => {
          if (errResponse instanceof BrickChangedElsewhere) {
            // The page has the stored brick now, and its banner lets the user choose
            log(
              pageLine(
                t('Save failed ({ms}ms).', { ms: new Date().getTime() - startTime }),
                'stderr'
              ),
              pageLine(
                t('The saved Logic Brick changed elsewhere since you opened it. Load the saved code, or keep your edits and save again to write over it.'),
                'stderr'
              )
            );
            return;
          }
          // A brick with its name was saved there since the dialog asked
          const taken = await isAlreadyExists(errResponse);
          const full = !taken && (await isStorageFull(errResponse));
          const msg = taken
            ? t('A Logic Brick called {name} exists already.', { name: fnPath })
            : full
              ? storageFullMessage()
              : // like "invalid syntax (<string>, line 3)"
                errResponse.error.message;
          if (taken || full) {
            notifyError(t("Couldn't save the Logic Brick"), msg);
          }

          log(
            pageLine(
              t('Save failed ({ms}ms).', { ms: new Date().getTime() - startTime }),
              'stderr'
            ),
            pageLine(msg, 'stderr')
          );
        });
    },
    [
      savedAs,
      log,
      functionId,
      navigateTo,
      saveFunction,
      setFunctionNode,
      run,
      namedValues,
      runDisabled,
      scope,
      functionInfo.code,
    ]
  );

  // The save dialog, which asks where to save the brick, and under what name
  const openSaveModal = useCallback(() => {
    modals.open({
      title: t('Save Logic Brick'),
      size: 'md',
      closeOnClickOutside: false,
      children: (
        <SaveFunctionForm
          name={fnInfo.name}
          org={fnInfo.org}
          bucket={fnInfo.bucket}
          environment={fnEnvironment}
          runtime={runtimePicker}
          inPlace={fnInfo.type === 'source'}
          own={functionId !== '' && fnInfo.type !== 'permanent'}
          exists={(org, bucket, name) =>
            brickExists(functionCatalog, savedAs(org, bucket, name).id)
          }
          onSave={(name, org, bucket, environment, replace) => {
            modals.closeAll();
            save(environment, org, bucket, name, editedCode!, replace);
          }}
        />
      ),
    });
  }, [
    fnInfo.name,
    fnInfo.org,
    fnInfo.bucket,
    fnInfo.type,
    functionId,
    functionCatalog,
    savedAs,
    editedCode,
    fnEnvironment,
    save,
    runtimePicker,
  ]);

  // Save's key: a saved brick of the user's saves in place, and a new or library brick opens the
  // save dialog
  const saveWithKey = () => {
    if (fnInfo.type === 'permanent' || functionId === '')
      return openSaveModal();

    save(fnEnvironment!, fnInfo.org, fnInfo.bucket, fnInfo.name, editedCode!);
  };

  return { isSaving, openSaveModal, saveWithKey, savedTo };
}
