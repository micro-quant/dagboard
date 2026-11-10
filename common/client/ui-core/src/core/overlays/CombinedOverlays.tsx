import { Suspense, useEffect, useState } from 'react';

import { useBackend } from '../backend/BackendProvider.tsx';
import { lazyPart } from '../common/lazy-part.tsx';
import { convertsCode } from '../code-import/useCodeImportStore.ts';
import useOverlayStore from '../hooks/useOverlayStore.ts';
import { useUserSettings } from '../user-settings/index.ts';
import classes from './CombinedOverlays.module.css';
import { DocumentTitleSyncronizer } from './DocumentTitleSyncronizer.tsx';
import { PageArrival } from './PageArrival.tsx';
import { useEscapeClosesToast } from './hooks/useEscapeClosesToast.ts';

// What the interactive walkthroughs of earlier versions kept in localStorage
export const REMOVED_STORAGE_KEYS = [
  'complete-tutorials',
  'tutorial-tag-filter',
  'hasSeenTooltipResumeButton',
];

// Each shows nothing where its code didn't download, and Settings says so in its place
const AppSpotlight = lazyPart(
  () =>
    import('./spotlight/AppSpotlight.tsx').then((m) => ({
      default: m.AppSpotlight,
    })),
  { fallback: 'none' }
);

// Mounted once Settings is first opened, as its chunk brings the forms, the table and the rich-text
// editor, which a page that never opens it doesn't need
const SettingsDialog = lazyPart(
  () => import('../user-settings/SettingsDialog.tsx'),
  {
    fallback: {
      dialog: {
        useOpened: () =>
          useOverlayStore((state) => state.activeOverlay?.type === 'settings'),
        close: () => useOverlayStore.getState().setActiveOverlay(null),
      },
    },
  }
);

const TipsHost = lazyPart(() => import('../tips/TipsHost.tsx'), {
  fallback: 'none',
});

// Only for a backend with bundles
const BundleOverlays = lazyPart(() => import('../bundles/BundleOverlays.tsx'), {
  fallback: 'none',
});

// Only for a backend with sources side by side
const SourceOverlays = lazyPart(() => import('../sources/SourceOverlays.tsx'), {
  fallback: 'none',
});

// Only for a backend that converts code
const ConvertCodeModal = lazyPart(
  () => import('../code-import/ConvertCodeModal.tsx'),
  { fallback: 'none' }
);

const Notifications = lazyPart(
  () =>
    import('@mantine/notifications').then((m) => ({
      default: m.Notifications,
    })),
  { fallback: 'none' }
);

export const CombinedOverlays = () => {
  // ** global state ** //
  const backend = useBackend();
  const { bundles, workspaceSources } = backend;
  const { data: favoriteDashboards = [] } = useUserSettings(
    (s) => s.favoriteDashboards
  );
  const settingsAsked = useOverlayStore(
    (state) => state.activeOverlay?.type === 'settings'
  );
  // ** local state ** //
  // Kept once opened, so the dialog closes as a Modal does and opens again at once
  const [settingsUsed, setSettingsUsed] = useState(false);
  if (settingsAsked && !settingsUsed) {
    setSettingsUsed(true);
  }

  // ** local vars ** //

  // ** effects ** //
  // Cleared once on load
  useEffect(() => {
    REMOVED_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
  }, []);
  // Escape closes the newest toast, which can cover what has the focus
  useEscapeClosesToast();

  // ** handlers ** //
  return (
    <>
      {/* Its own boundary, so Ctrl/⌘+K, which it listens for, works once its own chunk has loaded,
          whichever of the overlays below is still loading */}
      <Suspense fallback={null}>
        <AppSpotlight favoriteDashboards={favoriteDashboards} />
      </Suspense>
      <Suspense fallback={null}>
        <TipsHost />
        {bundles && <BundleOverlays />}
        {workspaceSources && <SourceOverlays />}
        {convertsCode(backend) && <ConvertCodeModal />}
        <Notifications
          limit={3}
          notificationMaxHeight={300}
          classNames={{ root: classes.notifications }}
        />
      </Suspense>
      {/* Its own boundary, so its first load doesn't hide the overlays above */}
      {settingsUsed && (
        <Suspense fallback={null}>
          <SettingsDialog />
        </Suspense>
      )}

      <DocumentTitleSyncronizer />
      <PageArrival />
    </>
  );
};
