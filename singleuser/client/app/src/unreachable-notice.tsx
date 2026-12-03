// The notice when the app's server gives no response for a file that a Python or R host needs,
// such as a package it loads on first import, which the Service Worker hasn't kept. The Service
// Worker opens the copy of the app it keeps, offline too, so the app still opens when its server
// doesn't answer, and closing and reopening the tab changes nothing. Offline, the packages load
// once the browser is back online. Online, the address may no longer serve the app: Reset and
// reload removes the copy, its Service Worker and its caches, so the reload asks the server for
// the page itself, and then either gets the app as the server serves it now, or shows the
// browser's own error for an address that's gone. The workspace, in IndexedDB, stays. The window
// shows the notice once, however many files fail, and each brick's run details keep their own error.
import { t } from '@microquant/model/core/i18n/locale';
import { Button, Group, Stack, Text } from '@mantine/core';
import { pageReload } from './browser-data.ts';

const NOTICE = 'mq-unreachable';

/** The caches the app's Service Worker fills: its releases' and its state's. */
const APP_CACHE = /^mq-release(-state)?:/;

/** The parts of the browser that a reset uses, which tests replace. */
export interface ResetBrowser {
  serviceWorker?: Pick<ServiceWorkerContainer, 'getRegistrations'>;
  caches?: Pick<CacheStorage, 'keys' | 'delete'>;
  reload(): void;
}

const thisBrowser = (): ResetBrowser => ({
  serviceWorker: globalThis.navigator?.serviceWorker,
  caches: globalThis.caches,
  reload: () => pageReload.reload(),
});

/**
 * Removes the copy of the app that this browser keeps: unregisters its Service Worker and deletes
 * its caches, then reloads, so the page comes from the server. A step the browser refuses is
 * skipped: the reload still goes ahead.
 */
export async function resetAndReload(browser: ResetBrowser = thisBrowser()): Promise<void> {
  try {
    const registrations = (await browser.serviceWorker?.getRegistrations()) ?? [];
    await Promise.all(registrations.map((registration) => registration.unregister()));
  } catch {
    // No Service Worker to remove
  }
  try {
    const names = (await browser.caches?.keys()) ?? [];
    await Promise.all(names.filter((name) => APP_CACHE.test(name)).map((name) => browser.caches!.delete(name)));
  } catch {
    // Caches the browser won't list hold no copy
  }
  browser.reload();
}

function UnreachableMessage({ host, online, browser }: { host: string; online: boolean; browser?: ResetBrowser }) {
  if (!online) {
    return <Text size="sm">{t("You're offline, so packages that this browser hasn't saved yet can't load. They load once you're back online.")}</Text>;
  }
  return (
    <Stack gap="xs">
      <Text size="sm">
        {t("Packages that this browser hasn't saved yet can't load, because {host} doesn't answer. If your connection works, this address may no longer serve the app: reset to remove the copy saved in this browser. Your workspace stays.", { host })}
      </Text>
      <Group gap="xs">
        <Button size="xs" variant="default" onClick={() => (browser ?? thisBrowser()).reload()}>
          {t('Reload')}
        </Button>
        <Button size="xs" onClick={() => void resetAndReload(browser)}>
          {t('Reset and reload')}
        </Button>
      </Group>
    </Stack>
  );
}

/**
 * Shows the notice, once however often it's called, for the app at `host`, with Reset and reload
 * while the browser is online.
 */
export async function showUnreachableNotice(
  { host = globalThis.location?.host ?? '', online = globalThis.navigator?.onLine ?? true, browser }: { host?: string; online?: boolean; browser?: ResetBrowser } = {},
): Promise<void> {
  // As ui-core loads them, lazily
  const { notifications } = await import('@mantine/notifications');
  notifications.hide(NOTICE);
  notifications.show({
    id: NOTICE,
    color: 'red',
    title: online ? t("Can't reach the app's server") : t("You're offline"),
    message: <UnreachableMessage host={host} online={online} browser={browser} />,
    autoClose: false,
  });
}
