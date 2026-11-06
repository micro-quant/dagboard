// Where Settings opens for the assistant's AI: Settings → AI's part with the form, and the
// account, where credits are bought.
import { openSettings } from '@microquant/ui-core/core/user-settings/openSettings.ts';

/** The part of Settings → AI that the form is, which `openSettings()` takes. */
export const AI_SOURCE_PART = 'dagboard-to-ai';

/** The settings section with the account, where credits are bought. */
export const ACCOUNT_SECTION = 'account';

/** Opens Settings → AI at the part that sets up the assistant's AI. */
export const openAiSettings = () => openSettings(AI_SOURCE_PART);
