// Edit this brick: a git library's brick, pinned to a commit, changes as a commit of the
// user's own on that commit, on a local branch named after the library and the dagboard, which only
// this workspace has. The commit is the library's whole tree with the brick changed, so what the
// brick imports from its library stays as it was. Saved, the dagboard moves each of its bricks of
// that library at that commit onto the new one, an edit like any other until the dagboard is saved.
// It renders in a modal, outside the dagboard's store, so it moves the nodes through `onCommitted`.
import { t } from '@microquant/model/core/i18n/locale';
import { useState } from 'react';
import { Alert, Box, Button, Group, Stack, Text } from '@mantine/core';
import {
  gitReference,
  type CommitGitBrickResponse,
} from '@microquant/contracts/sources';

import { useBackend } from '../../../../core/backend/BackendProvider.tsx';
import { rejectionMessage } from '../../../../core/backend/errors.ts';
import { useBusyFocus } from '../../../../core/hooks/useBusyFocus.ts';
import useAppRouter from '../../../../core/hooks/useAppRouter.tsx';
import MonacoEditor from '../../../../functions/components/editor/MonacoEditor.tsx';
import useFunctionInfo from '../../../../functions/hooks/useFunctionInfo.ts';
import { runtimeName } from '../../../../functions/utils/fn-utils.ts';

interface EditGitBrickDialogProps {
  /** The brick, `<repo>@<commit>/<module.path>`. */
  brick: string;
  /** The dagboard's title, which names the local branch. */
  dagboard: string;
  onCommitted: (committed: CommitGitBrickResponse) => void;
  onCancel: () => void;
  /**
   * The code typed, kept beside the dialog: a dialog opened over it, such as the prompt that asks
   * before leaving with its changes, takes its place until it closes, and it then comes back with it.
   */
  draft?: { code?: string };
}

export function EditGitBrickDialog({
  brick,
  dagboard,
  onCommitted,
  onCancel,
  draft,
}: EditGitBrickDialogProps) {
  const { workspaceSources } = useBackend();
  const { data: info, error } = useFunctionInfo(brick);
  const [code, setCode] = useState<string | undefined>(draft?.code);
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Where the commit fails, the dialog stays to say why, and Save takes back the focus
  const saveRef = useBusyFocus(busy);
  const git = gitReference(brick)!;
  const runtime = runtimeName(info?.metadata?.runtimeEnvId);
  const changed = code !== undefined && code !== info?.code;
  // Leaving the dagboard with the changed code asks first, as the brick's editor does: Back,
  // Forward, a link or a push, and a reload or a closed tab
  useAppRouter(changed);

  const save = async () => {
    setBusy(true);
    setFailed(undefined);
    try {
      onCommitted(
        await workspaceSources!.commitGitBrick({
          brick,
          code: code!,
          dagboard,
        })
      );
    } catch (rejection) {
      setFailed(await rejectionMessage(rejection));
      setBusy(false);
    }
  };

  return (
    <Stack data-testid="edit-git-brick">
      <Text size="sm">
        {t(
          "{path} is in {repo} at commit {commit}. Saving it makes a commit of your own on that one, which only this workspace has, and this dagboard then uses {repo}'s Logic Bricks at your commit, so what {path} imports stays as it was.",
          { path: git.path, repo: git.repo, commit: git.commit.slice(0, 7) },
        )}
      </Text>
      {error && (
        <Alert color="red" title={t("The code can't be read")}>
          {error.message}
        </Alert>
      )}
      <Box h={360}>
        <MonacoEditor
          code={code ?? info?.code ?? ''}
          functionId={runtime === undefined ? brick : `${runtime}/${git.path}`}
          isLoading={info === undefined}
          readOnly={info === undefined}
          onCodeChange={(typed) => {
            if (draft) draft.code = typed;
            setCode(typed);
          }}
        />
      </Box>
      {failed && (
        <Alert color="red" title={t('Not saved')}>
          {failed}
        </Alert>
      )}
      <Group justify="flex-end">
        <Button variant="default" onClick={onCancel} disabled={busy}>
          {t('Cancel')}
        </Button>
        <Button
          ref={saveRef}
          loading={busy}
          disabled={!changed}
          onClick={() => void save()}
          data-testid="edit-git-brick-save"
        >
          {t('Save as my commit')}
        </Button>
      </Group>
    </Stack>
  );
}
