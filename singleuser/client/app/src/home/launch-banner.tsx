// The welcome's banner for the public launch: on the day the source opens, "We're open source: star
// us on GitHub", and on the day of the Product Hunt launch, "We're on Product Hunt today", each
// linking its page in a new tab, and only once the config has that page's URL. The days are the
// config's (config.ts's `launch`), in its time zone, so the banner needs no server and goes by
// itself once its day is over. Its × hides that day's banner in this browser for good. It shows
// nothing in the build's copy of the home, which is the same on every day (prerendering.ts), and
// takes no room on the welcome, which places it above the headline.
import { useState } from 'react';
import { Anchor, CloseButton, Group, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { APP_CONFIG, type AppConfig } from '../config.ts';
import { PRERENDER } from '../prerendering.ts';

/** What the app keeps in localStorage once the visitor has closed a banner: the kind it was. */
export const LAUNCH_BANNER_KEY = 'dagboard-launch-banner';

/** Which of the launch's banners a day shows. */
export type LaunchBannerKind = 'open-source' | 'product-hunt';

/** A banner to show: its kind, and the page it links. */
export interface LaunchBanner {
  kind: LaunchBannerKind;
  href: string;
}

/** `now`'s day in `timeZone`, as `YYYY-MM-DD`. */
export function dayIn(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/**
 * The banner the launch shows at `now`: on its open-source day, GitHub's, and on its Product Hunt
 * day, Product Hunt's, each only with its URL, or none on another day, without `launch`, or with a
 * time zone the browser doesn't know.
 */
export function launchBanner(now: Date, { githubUrl, launch }: Pick<AppConfig, 'githubUrl' | 'launch'>): LaunchBanner | undefined {
  if (launch === undefined) return undefined;
  let day: string;
  try {
    day = dayIn(now, launch.timeZone);
  } catch {
    return undefined;
  }
  if (day === launch.openSourceDay && githubUrl !== undefined) return { kind: 'open-source', href: githubUrl };
  if (day === launch.productHuntDay && launch.productHuntUrl !== undefined) return { kind: 'product-hunt', href: launch.productHuntUrl };
  return undefined;
}

/** Whether this browser's visitor closed the banner of `kind`. Without storage, no. */
export function closedBanner(kind: LaunchBannerKind, storage: () => Storage = () => localStorage): boolean {
  try {
    return storage().getItem(LAUNCH_BANNER_KEY) === kind;
  } catch {
    return false;
  }
}

/** Keeps that the visitor closed the banner of `kind`. */
function close(kind: LaunchBannerKind): void {
  try {
    localStorage.setItem(LAUNCH_BANNER_KEY, kind);
  } catch {
    // Not kept, where the browser keeps nothing: it shows again on the next visit
  }
}

/** The banner's text, which its link is. */
const bannerText = (kind: LaunchBannerKind) => (kind === 'open-source' ? t("We're open source: star us on GitHub") : t("We're on Product Hunt today"));

export function LaunchBannerNote({ config = APP_CONFIG, now = () => new Date() }: { config?: AppConfig; now?: () => Date }) {
  const [banner] = useState(() => (PRERENDER.active ? undefined : launchBanner(now(), config)));
  const [closed, setClosed] = useState(() => banner !== undefined && closedBanner(banner.kind));
  if (banner === undefined || closed) return null;
  return (
    <Group
      data-testid="launch-banner"
      role="note"
      gap={4}
      wrap="nowrap"
      mx="auto"
      w="fit-content"
      maw="100%"
      pl={14}
      pr={4}
      h={32}
      bg="var(--app-tint)"
      style={{ borderRadius: 999, border: '1px solid var(--app-tint-border)' }}
    >
      <Text size="sm" fw={500} truncate>
        <Anchor href={banner.href} target="_blank" rel="noopener noreferrer" inherit>
          {bannerText(banner.kind)}
        </Anchor>
      </Text>
      <CloseButton
        size="sm"
        radius="xl"
        aria-label={t('Dismiss')}
        onClick={() => {
          close(banner.kind);
          setClosed(true);
        }}
      />
    </Group>
  );
}
