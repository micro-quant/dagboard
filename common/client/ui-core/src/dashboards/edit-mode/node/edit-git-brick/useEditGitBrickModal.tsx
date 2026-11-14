import { t } from '@microquant/model/core/i18n/locale';
import { modals } from '@mantine/modals';
import { gitReference } from '@microquant/contracts/sources';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';

import { useBackend } from '../../../../core/backend/BackendProvider.tsx';
import useOverlayStore from '../../../../core/hooks/useOverlayStore.ts';
import { useKeepLocalCommit } from '../../../../core/sources/git-versions-query.ts';
import { useScope } from '../../../../core/tenant/TenantProvider.tsx';
import { useDagboardContext } from '../../../providers/DagboardProvider/DagboardProvider.tsx';
import { EditGitBrickDialog } from './EditGitBrickDialog.tsx';
import { repinned } from './repinned.ts';

const EDIT_GIT_BRICK_MODAL_ID = 'edit-git-brick';

/**
 * Opens Edit this brick on a git library's brick. Once the change is a commit, every node
 * of the dagboard that uses that library at the brick's commit moves to the new one, as edits
 * Discard changes undoes. The commit, a fork of the library, then replaces the library across the
 * workspace's other dagboards, as npm's `overrides` replaces a package, where the backend updates
 * libraries there: each that uses the library is checked with the fork, and those that pass move
 * to it (LibraryUpdate.tsx).
 */
export const useEditGitBrickModal = () => {
  const nodesById = useDagboardContext((s) => s.nodesById);
  const updateNode = useDagboardContext((s) => s.updateNode);
  const id = useDagboardContext((s) => s.dashboard.id);
  const bucket = useDagboardContext((s) => s.dashboard.bucket);
  const { workspaceSources } = useBackend();
  const scope = useScope();
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const keepLocalCommit = useKeepLocalCommit();

  // The fork across the workspace's other dagboards, which leaves out the open one, if it's theirs
  const replaceAcrossWorkspace = (repo: string, commit: string) => {
    if (
      workspaceSources?.checkLibraryUpdate === undefined ||
      workspaceSources.applyLibraryUpdate === undefined
    ) {
      return;
    }
    setActiveOverlay({
      type: 'libraryUpdate',
      repo: repo.toLowerCase(),
      to: commit,
      version: commit.slice(0, 7),
      fork: true,
      editing:
        id !== NEW_PAGE_ID && bucket === scope.privateBucket
          ? { dagboard: id }
          : {},
    });
  };

  return (brick: string) => {
    const git = gitReference(brick)!;
    const draft: { code?: string } = {};
    modals.open({
      modalId: EDIT_GIT_BRICK_MODAL_ID,
      title: t('Edit {brick}', { brick: git.path }),
      size: 'xl',
      // Neither closes it, so it never drops its code: Escape in the code editor would, unless
      // a widget in it took the key
      closeOnClickOutside: false,
      closeOnEscape: false,
      children: (
        <EditGitBrickDialog
          brick={brick}
          dagboard={id === NEW_PAGE_ID ? 'Untitled' : id}
          draft={draft}
          onCommitted={({ commit }) => {
            for (const [nodeId, functionId] of repinned(
              nodesById,
              git.repo,
              git.commit,
              commit
            )) {
              updateNode(nodeId, { functionId });
            }
            keepLocalCommit(git.repo, commit, git.commit);
            modals.close(EDIT_GIT_BRICK_MODAL_ID);
            replaceAcrossWorkspace(git.repo, commit);
          }}
          onCancel={() => modals.close(EDIT_GIT_BRICK_MODAL_ID)}
        />
      ),
    });
  };
};
