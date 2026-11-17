// One gentle note, once in this browser: after the user's first dagboard that computed again
// after they edited it, the step the analytics count as a visitor making a dagboard their own, a
// small note in the corner asks them to star the public repo or join the Discord, with the links the
// config has. It doesn't block anything, closes with its ×, and never shows again, closed or not:
// localStorage keeps that it showed. Where the browser stores nothing, it doesn't show, since it
// couldn't remember. Only the app's page starts it (main.tsx), never the AI client's frame.
import { Anchor, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { followEvents } from './analytics.ts';
import { APP_CONFIG, type AppConfig } from './config.ts';

/** Where this browser keeps that the note showed. */
export const STAR_NUDGE_KEY = 'microquant.starNudge';

const NOTICE = 'mq-star-nudge';

/** A link of the note's. */
export interface NudgeLink {
  title: string;
  href: string;
}

/** The note's links, for those the config has: the repo to star, then the Discord to join. */
export function nudgeLinks({ githubUrl, discordUrl }: Pick<AppConfig, 'githubUrl' | 'discordUrl'>): NudgeLink[] {
  return [
    ...(githubUrl === undefined ? [] : [{ title: t('Star us on GitHub'), href: githubUrl }]),
    ...(discordUrl === undefined ? [] : [{ title: t('Join the Discord'), href: discordUrl }]),
  ];
}

/**
 * Takes the note's one showing in this browser: true the first time, when `storage` keeps that it
 * showed, and false after, or when `storage` can't be read or written.
 */
export function takeShowing(storage: Pick<Storage, 'getItem' | 'setItem'> | undefined): boolean {
  try {
    if (storage === undefined || storage.getItem(STAR_NUDGE_KEY) !== null) return false;
    storage.setItem(STAR_NUDGE_KEY, new Date().toISOString());
    return true;
  } catch {
    return false;
  }
}

/** The note's text and its links, side by side. */
function NudgeMessage({ links }: { links: NudgeLink[] }) {
  return (
    <Text size="sm">
      {links.map((link, i) => (
        <span key={link.href}>
          {i > 0 && ' · '}
          <Anchor href={link.href} target="_blank" rel="noopener noreferrer" size="sm">
            {link.title}
          </Anchor>
        </span>
      ))}
    </Text>
  );
}

/** Shows the note in the corner, until its × closes it. */
async function showNote(links: NudgeLink[]): Promise<void> {
  // As ui-core loads them, lazily
  const { notifications } = await import('@mantine/notifications');
  notifications.show({
    id: NOTICE,
    title: t('Enjoying dagboard.ai?'),
    message: <NudgeMessage links={links} />,
    autoClose: false,
    withCloseButton: true,
  });
}

interface StarNudgeOptions {
  config?: Pick<AppConfig, 'githubUrl' | 'discordUrl'>;
  /** Default: the window's localStorage, if it has one it may read. */
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  /** Default: Mantine's notifications. */
  show?: (links: NudgeLink[]) => void;
  /** Whether the page is in a frame, such as an AI client's, where the note never shows. Default: the window's. */
  framed?: boolean;
}

function windowStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Shows the note once the user's first dagboard has computed again after an edit, unless this
 * browser showed it before, the config has no link, or the page is in a frame. Returns what stops it.
 */
export function startStarNudge({
  config = APP_CONFIG,
  storage = windowStorage(),
  show = (links) => void showNote(links),
  framed = window.self !== window.top,
}: StarNudgeOptions = {}): () => void {
  const links = nudgeLinks(config);
  if (framed || links.length === 0) return () => undefined;
  const stop = followEvents((name) => {
    if (name !== 'Dagboard rerun after edit') return;
    stop();
    if (takeShowing(storage)) show(links);
  });
  return stop;
}
