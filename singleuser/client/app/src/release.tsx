// The release build's start-up in the window: it registers the Service Worker that
// @microquant/release builds, sw.js at the base, once the page has loaded, and shows a notice when
// a newer release is ready, with a Reload button that switches this tab only, since the Service
// Worker switches a tab when it navigates. A release with a higher schema upgrades the workspace
// when a tab opens it, after which this tab can't save, so its notice says to reload to keep
// saving. On a first visit, the Service Worker holds back the rest of the release, past the
// files a tab needs, until a tab asks: this one asks once it has settled, as when its first
// Pyodide host has loaded Pyodide, or once it's hidden, so the rest doesn't share the link with
// what the tab is still loading. `vite build` and `vite dev` register nothing (main.tsx).
import { t } from '@microquant/model/core/i18n/locale';
import { Button, Group, Stack, Text } from '@mantine/core';
import { onReleaseReady, releaseStatus, type ReleaseController, type ReleaseInfo } from '@microquant/release';

/** The release this tab was built as, which Vite defines as __RELEASE__. */
interface AppRelease {
  build: string;
  schema: number;
}

/** A newer release than this tab's, which a reload switches to. */
export interface ReleaseNotice {
  release: ReleaseInfo;
  /** Its schema is higher than this tab's: once a tab runs it, this one can't save. */
  upgrade: boolean;
}

/** How often a visible tab asks the Service Worker to read release.json, besides each navigation's check. */
export const CHECK_EVERY = 30 * 60_000;

/** The parts of navigator.serviceWorker that the start-up uses. */
export interface ReleaseContainer {
  readonly controller: ReleaseController | null;
  /** The registration, once its Service Worker is active, as on a first visit before it controls the tab. */
  readonly ready: Promise<{ readonly active: ReleaseController | null }>;
  register(url: string, options: RegistrationOptions): Promise<unknown>;
}

interface StartReleaseOptions {
  /** This tab's release. */
  running: AppRelease;
  /** The app's base, import.meta.env.BASE_URL, which is the Service Worker's scope. */
  base: string;
  /** Shows a notice: once for each newer release. Default: showReleaseNotice(). */
  notify?: (notice: ReleaseNotice) => void;
  /** Default: navigator.serviceWorker, and nothing where there's none. */
  container?: ReleaseContainer;
  /**
   * Resolves once this tab no longer needs the network to itself, such as when its first Pyodide
   * host has loaded Pyodide. On a first visit, the Service Worker then caches the rest of the
   * release, as it does when the tab is hidden first. Default: at once.
   */
  settled?: Promise<unknown>;
}

const warn = (what: string) => (error: unknown) => console.warn(`[release] ${what}:`, error);

/** Registers the Service Worker once the page has loaded, and watches for newer releases. Returns the function that stops. */
export function startRelease({ running, base, notify, container = navigator.serviceWorker, settled = Promise.resolve() }: StartReleaseOptions): () => void {
  if (container === undefined) {
    return () => {};
  }
  const scope = new URL(base, location.href).href;
  // The release the Service Worker served this tab, which it says; null while it hasn't, as on a
  // first visit, when only this tab's build tells
  let own: ReleaseInfo | null = null;
  const told = new Set<string>();
  const consider = (release: ReleaseInfo | null) => {
    if (release === null || told.has(release.id) || (own ? release.id === own.id : release.build === running.build)) {
      return;
    }
    told.add(release.id);
    const notice = { release, upgrade: release.schema > (own?.schema ?? running.schema) };
    if (notify) {
      notify(notice);
    } else {
      showReleaseNotice(notice).catch(warn('showing the notice'));
    }
  };
  const ask = async (check: boolean) => {
    if (container.controller !== null) {
      const status = await releaseStatus(container.controller, { check });
      own = status.running ?? own;
      consider(status.ready);
    }
  };
  const stopListening = onReleaseReady(scope, consider);
  // Any ask has the Service Worker cache the rest; on a first visit, nothing controls the tab to
  // ask at start, so it asks the active Service Worker once, when the tab has settled or is hidden
  let asked = container.controller !== null;
  const askForTheRest = () => {
    if (!asked) {
      asked = true;
      container.ready.then(({ active }) => active && releaseStatus(active)).catch(warn('asking for the rest'));
    }
  };
  const hidden = () => {
    if (document.visibilityState === 'hidden') {
      askForTheRest();
    }
  };
  document.addEventListener('visibilitychange', hidden);
  void settled.then(askForTheRest);
  const start = () => {
    container.register(`${base}sw.js`, { scope: base, updateViaCache: 'none' }).catch(warn('registering sw.js'));
    ask(false).catch(warn('asking for the release'));
  };
  if (document.readyState === 'complete') {
    start();
  } else {
    window.addEventListener('load', start, { once: true });
  }
  const timer = setInterval(() => {
    if (document.visibilityState === 'visible') {
      ask(true).catch(warn('checking for a release'));
    }
  }, CHECK_EVERY);
  return () => {
    asked = true;
    window.removeEventListener('load', start);
    document.removeEventListener('visibilitychange', hidden);
    clearInterval(timer);
    stopListening();
  };
}

const NOTICE = 'mq-release';

/** The notice's text and its Reload button. */
function ReleaseMessage({ notice, reload }: { notice: ReleaseNotice; reload: () => void }) {
  return (
    <Stack gap="xs">
      <Text size="sm">
        {notice.upgrade
          ? t('It upgrades your workspace, so this tab stops saving once another tab runs it. Reload to keep saving.')
          : t('Reload to switch this tab to it. Other tabs keep theirs until they reload.')}
      </Text>
      <Group justify="flex-end">
        <Button size="xs" onClick={reload}>
          {t('Reload')}
        </Button>
      </Group>
    </Stack>
  );
}

/** Shows the notice with Mantine's notifications, which ui-core's layout mounts, in place of an earlier one. */
export async function showReleaseNotice(notice: ReleaseNotice, reload = () => location.reload()): Promise<void> {
  // As ui-core loads them, lazily
  const { notifications } = await import('@mantine/notifications');
  notifications.hide(NOTICE);
  notifications.show({
    id: NOTICE,
    title: t('A new release of dagboard.ai is ready'),
    message: <ReleaseMessage notice={notice} reload={reload} />,
    autoClose: false,
  });
}
