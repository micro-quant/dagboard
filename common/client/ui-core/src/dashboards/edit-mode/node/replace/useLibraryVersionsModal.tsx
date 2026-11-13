import { modals } from '@mantine/modals';
import { t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../../../../core/backend/BackendProvider.tsx';
import useOverlayStore from '../../../../core/hooks/useOverlayStore.ts';
import { useScope } from '../../../../core/tenant/TenantProvider.tsx';
import { useDagboardContext } from '../../../providers/DagboardProvider/DagboardProvider.tsx';
import type { GitVersionOption } from './git-versions.ts';
import { LibraryVersionsDialog } from './LibraryVersionsDialog.tsx';

const LIBRARY_VERSIONS_MODAL_ID = 'library-versions';

/** A version of a git library to update to: its commit, its tag if one names it, and its name. */
export type LibraryUpdateTo = Pick<GitVersionOption, 'commit' | 'tag'> & {
  name: string;
};

/**
 * Opens a git library's moves on the dagboard as a whole: aligned on `move`, a version the
 * dagboard uses, by its commit, at once, or updated to `move`, a version, at once, or else moved
 * to the version the user picks. Each replace is an edit, which Discard changes undoes. An update
 * goes on across the workspace's other dagboards that use the library, where the backend updates
 * libraries there, once the open dagboard's bricks moved in its unsaved changes.
 */
export const useLibraryVersionsModal = () => {
  const nodesById = useDagboardContext((s) => s.nodesById);
  const edges = useDagboardContext((s) => s.edges);
  const nodeAliases = useDagboardContext((s) => s.nodeAliases);
  const replaceBrick = useDagboardContext((s) => s.replaceBrick);
  const dagboard = useDagboardContext((s) => s.dashboard);
  const { workspaceSources } = useBackend();
  const scope = useScope();
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);

  // The update across the workspace's other dagboards, which leaves out the open one, if it's theirs
  const updateWorkspace = (repo: string, to: LibraryUpdateTo) => {
    if (
      workspaceSources?.checkLibraryUpdate === undefined ||
      workspaceSources.applyLibraryUpdate === undefined
    ) {
      return;
    }
    setActiveOverlay({
      type: 'libraryUpdate',
      repo,
      to: to.commit,
      version: to.name,
      editing:
        dagboard.bucket === scope.privateBucket ? { dagboard: dagboard.id } : {},
    });
  };

  return (repo: string, move?: string | LibraryUpdateTo) => {
    const update = typeof move === 'object' ? move : undefined;
    const align = typeof move === 'string' ? move : undefined;
    modals.open({
      modalId: LIBRARY_VERSIONS_MODAL_ID,
      title:
        update !== undefined
          ? t('Update {repo} to {version}', { repo, version: update.name })
          : align === undefined
            ? `Upgrade ${repo}`
            : `Align ${repo}`,
      size: 'xl',
      closeOnClickOutside: false,
      children: (
        <LibraryVersionsDialog
          repo={repo}
          wiring={{ nodesById, edges, nodeAliases }}
          {...(align !== undefined && { align })}
          {...(update !== undefined && {
            update: {
              commit: update.commit,
              ...(update.tag !== undefined && { tag: update.tag }),
            },
            onMoved: () => updateWorkspace(repo, update),
          })}
          onReplace={(nodeIds, node, mapping) => {
            replaceBrick(nodeIds, node, mapping);
            modals.close(LIBRARY_VERSIONS_MODAL_ID);
          }}
          onCancel={() => modals.close(LIBRARY_VERSIONS_MODAL_ID)}
        />
      ),
    });
  };
};
