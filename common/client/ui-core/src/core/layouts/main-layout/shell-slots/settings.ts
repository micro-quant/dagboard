// A section that an edition adds to the Settings dialog.
import type { ComponentType } from 'react';

/** A section that an edition adds to the Settings dialog, such as its AI's. */
export interface SettingsSection {
  /** What `openSettings()` takes to open the dialog at it, such as `ai`. */
  id: string;
  /**
   * Other ids that open the dialog at it, scrolled to one of its parts: the element whose id is
   * `settingsPartId()` of the id's value, such as `{ 'ai-clients': 'ai-to-dagboard' }` for an id
   * that once named a section of its own.
   */
  parts?: Readonly<Record<string, string>>;
  label: string;
  icon: string;
  /** The one line under its label in the list, such as which AI is linked. Without it, none. */
  useStatus?: () => string | undefined;
  /**
   * The section, beside the list. `part` is the part asked for, one of `parts`' values, so a section
   * that shows one part at a time can open at it.
   */
  Component: ComponentType<{ part?: string }>;
}
