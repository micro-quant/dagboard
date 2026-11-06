import { Suspense } from 'react';
import { t } from '@microquant/model/core/i18n/locale';

import { useAppearanceEditorStore } from '../../appearance/appearance-editor.ts';
import { lazyPart } from '../../common/lazy-part.tsx';
import { AppearanceSettings } from './AppearanceSettings.tsx';
import type { SharedSection } from './shared-section.ts';
import { useTheme } from './useTheme.ts';

function useAppearanceStatus(): string {
  return t(
    'Theme: {theme, select, light {light} dark {dark} other {system}}',
    { theme: useTheme() }
  );
}

const AppearanceEditor = lazyPart(() =>
  import('../../appearance/AppearanceEditor.tsx').then((m) => ({
    default: m.AppearanceEditor,
  }))
);

/**
 * The theme, the search's results, and the appearance's editor, where the user can edit it, which
 * opens in the section's place. Their labels and choices say what they do, with no line under
 * them. Keyboard shortcuts show only in the shortcuts dialog.
 */
function Appearance() {
  const editing = useAppearanceEditorStore((state) => state.editing);
  return editing ? (
    <Suspense fallback={null}>
      <AppearanceEditor />
    </Suspense>
  ) : (
    <AppearanceSettings />
  );
}

export const APPEARANCE: SharedSection = {
  id: 'appearance',
  get label() {
    return t('Appearance');
  },
  icon: 'tabler:palette',
  useStatus: useAppearanceStatus,
  Component: Appearance,
};
