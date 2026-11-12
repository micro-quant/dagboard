// Keyboard shortcuts, at /shortcuts, which Learn more opens in place of its dialog: the
// app's shortcuts, as its shell slots name them, in ui-core's groups, with this computer's keys,
// which the line under the title names. It loads lazily.
import { t } from '@microquant/model/core/i18n/locale';
import KeyboardShortcutsModal from '@microquant/ui-core/core/overlays/KeyboardShortcutsModal.tsx';
import { isMac } from '@microquant/ui-core/core/overlays/shortcut-keys.ts';
import { AppPage } from './AppPage.tsx';

export default function ShortcutsRoute() {
  return (
    <AppPage id="shortcuts-title" title={t('Keyboard shortcuts')} lead={isMac() ? t('Keys as on a Mac.') : t('Keys as on Windows and Linux.')} maw={840}>
      <KeyboardShortcutsModal />
    </AppPage>
  );
}
