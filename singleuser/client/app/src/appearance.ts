// The app's appearance where none is saved: studio's settings less its landing page's,
// with the approved visuals' colors, corners, fonts, buttons and chart colors, and
// dagboard.ai's name and logos.
import type { DefaultAppearance } from '@microquant/ui-core/core/appearance/Appearance.types.ts';
import { APP_BASE } from './app-origin.ts';
import APP_APPEARANCE_FIELDS from './appearance.json';

const APP_NAME = 'dagboard.ai';

export const APP_APPEARANCE: DefaultAppearance = {
  fields: APP_APPEARANCE_FIELDS as unknown as DefaultAppearance['fields'],
  branding: {
    name: APP_NAME,
    title: APP_NAME,
    // Each scheme's wordmark, in public/, on the app's origin
    logo: {
      light: `${APP_BASE}logo-light.svg`,
      dark: `${APP_BASE}logo-dark.svg`,
    },
  },
};
