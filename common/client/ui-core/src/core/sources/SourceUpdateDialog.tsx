// Check a source for updates, which Settings' Sources opens for a source the app reads at a
// version, such as a git source at its pinned commit: the backend reads what the source has now and
// answers what it changes beside the version the app reads, file by file, with a git source's
// commits. The user reviews it in the trust dialog, each file as its diff, as an update of a source
// in Sources is reviewed, with the source's dagboards it would put out of sync with their
// Logic Bricks and what a scan finds in the Logic Bricks and widgets' code it changes,
// and trusting it has the app read the new version from then on. A git source's trusted commit
// then carries on to the workspace's dagboards that use the library at another commit, which
// the library's update checks and moves (LibraryUpdate.tsx). It reports inline and
// shows no Iconify icon, as Add a source doesn't. Closing it goes back to Settings' Sources.
import useOverlayStore from '../hooks/useOverlayStore.ts';
import { SourceUpdate } from './source-update/SourceUpdate.tsx';
import { useSourceChanges } from './workspace-sources.ts';

export { Commits } from './source-update/Commits.tsx';
export { fileKind, trustFile } from './source-update/files.ts';
export { OtherFiles } from './source-update/OtherFiles.tsx';

export function SourceUpdateDialog() {
  const { sources } = useSourceChanges();
  const overlay = useOverlayStore((state) =>
    state.activeOverlay?.type === 'reviewSourceUpdate'
      ? state.activeOverlay
      : undefined
  );
  if (!sources || !overlay) return null;
  // Each check the user opens starts afresh
  return (
    <SourceUpdate
      key={overlay.namespace}
      sources={sources}
      namespace={overlay.namespace}
    />
  );
}
