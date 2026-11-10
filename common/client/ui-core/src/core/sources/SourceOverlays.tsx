// The sources' overlays, for a backend with sources side by side: Add a source, Check for
// updates, a git library's update across the workspace, Use, Remove, and the Python environment's update. CombinedOverlays loads them lazily, as it loads the bundles' overlays.
import { AddSourceDialog } from './AddSourceDialog.tsx';
import { EnvironmentUpdateDialog } from './EnvironmentUpdate.tsx';
import { LibraryUpdateDialog } from './LibraryUpdate.tsx';
import { RemoveSourceDialog } from './RemoveSourceDialog.tsx';
import { SourceUpdateDialog } from './SourceUpdateDialog.tsx';
import { UseDagboardDialog } from './UseDagboardDialog.tsx';

export default function SourceOverlays() {
  return (
    <>
      <AddSourceDialog />
      <SourceUpdateDialog />
      <LibraryUpdateDialog />
      <UseDagboardDialog />
      <RemoveSourceDialog />
      <EnvironmentUpdateDialog />
    </>
  );
}
