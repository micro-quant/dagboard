// The welcome's note for Safari's and Firefox's visitors: the app runs fully in Chromium-based
// browsers, and its core in Safari and Firefox, as the Browsers page of the docs says, which it
// links. Other browsers don't see it. It goes by the browser's engine, from its user agent, in the
// page: every browser on an iPhone or iPad is WebKit, as Safari is, whatever its name. It shows
// nothing in the build's copy of the home, which is the same for every browser (prerendering.ts).
import { useState } from 'react';
import { Anchor, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { PRERENDER } from '../prerendering.ts';
import { SITE_PAGES } from '../site-pages.ts';

/** Whether the browser of `userAgent` runs the app's core only: Firefox, Safari, and any browser on an iPhone or iPad. */
export function runsCoreOnly(userAgent: string): boolean {
  if (/\b(iPhone|iPad|iPod)\b/.test(userAgent)) return true;
  if (/\bFirefox\//.test(userAgent)) return true;
  // Safari, and the other WebKit browsers that call themselves Safari, with its Version/
  return /\bVersion\/[\d.]+.*\bSafari\//.test(userAgent) && !/\b(Chrome|Chromium|HeadlessChrome)\//.test(userAgent);
}

export function BrowserNote({ userAgent = () => navigator.userAgent }: { userAgent?: () => string }) {
  const [shown] = useState(() => !PRERENDER.active && runsCoreOnly(userAgent()));
  if (!shown) return null;
  return (
    <Text data-testid="browser-note" size="sm" c="dimmed" ta="center">
      {t("Safari and Firefox run the app's core. For all of it, use a Chromium-based browser, such as Chrome or Edge.")}{' '}
      <Anchor href={SITE_PAGES.docs('browsers')} inherit>
        {t('About browsers')}
      </Anchor>
    </Text>
  );
}
