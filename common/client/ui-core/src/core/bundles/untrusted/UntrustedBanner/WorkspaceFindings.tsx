import { isWidgetCode } from '@microquant/api-core';

import { WORKSPACE_LIBRARY } from '../../../types/UserSettings.ts';
import { useUserSettings } from '../../../user-settings/hooks/useUserSettings.ts';
import { CodeFindings, dagboardsDescription } from '../CodeFindings.tsx';
import type { TrustFile } from '../TrustDialog.tsx';

// The checks of a dagboard's bricks, `_private/<name>`, scanned as the files a repo keeps them in,
// `<library>/<module/path>.py`, so that their imports of the workspace's library count as their own
export function WorkspaceFindings({
  dagboard,
  description,
  files,
}: {
  dagboard: string;
  description?: string;
  files: TrustFile[];
}) {
  const settings = useUserSettings(
    (s) => s.workspaceLibrary ?? WORKSPACE_LIBRARY
  );
  if (settings.isPending) return null;
  const library = settings.data ?? WORKSPACE_LIBRARY;
  return (
    <CodeFindings
      name={dagboard}
      description={dagboardsDescription([{ id: dagboard, description }])}
      files={files.flatMap(({ kind, path, id, text }) =>
        text === undefined
          ? []
          : kind === 'brick'
            ? [{ path: repoPath(library, id), text, label: id }]
            : isWidgetCode(path)
              ? [{ path, text }]
              : []
      )}
    />
  );
}

const repoPath = (library: string, id: string) =>
  `${library}/${id.slice(id.indexOf('/') + 1).replaceAll('.', '/')}.py`;
