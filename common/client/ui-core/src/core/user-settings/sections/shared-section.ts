import type { SettingsSection } from '../../layouts/main-layout/ShellSlots.tsx';
import type { SharedSettingsSection } from '../openSettings.ts';

/** A shared section, whose id is one of the shared ids. */
export interface SharedSection extends SettingsSection {
  id: SharedSettingsSection;
}
