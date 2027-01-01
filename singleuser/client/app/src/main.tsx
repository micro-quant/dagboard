// The app's entry: starts the monoserver in a module worker, connects to it, and
// renders the app. The window starts the Pyodide hosts the monoserver runs bricks in (workers.ts).
// The release build also registers its Service Worker, which caches the rest of the release once
// a Pyodide host has loaded, and says when a newer release is ready (release.tsx). Once the
// Service Worker has the release, a page that runs bricks starts its first Pyodide host at once,
// rather than when its dagboard first computes. A first visit doesn't, so Pyodide's
// download doesn't share the link with the page's own, and neither does WebKit. A build
// that names a Sentry DSN or a Plausible site starts the error reports first, so they see the
// start too, though Sentry's SDK loads after the page's scripts (error-reports.ts), and counts the
// router's page views, and the dagboards' saves (analytics.ts). The app's fonts are its own files
// (fonts.css), which start loading before Pyodide does, and the app renders once they have,
// for at most 3 s, so the text doesn't move when they swap in, and theme.css has its theme's colours for each scheme. A save after a
// compute keeps the dagboard's picture (app-shell's home/previews.ts). Settings → Widgets' Package registries,
// Publishers and Install from npm are there unless flags.ts turns them off. A build that
// offers cloud drives keeps the user's sign-in to each in the window (drives.ts). One that
// offers subscribers' sign-in gives it to the assistant, which asks on a subscriber's AI credits while
// they have no key of their own (account/access.ts), and keeps the workspace in the
// subscriber's account too (account/account-drive.ts). While the user lets local AI apps use
// the workspace, the page connects to the relay of dagboard.ai's MCP server on their computer, runs
// the calls it passes, and shows that an AI app is connected (local-ai/), once the build says
// the server is on npm, or this browser turns it on (flags.ts), as the page loads or, in a page
// that loaded before, once the user turns it on in Settings → AI (local-ai/started.ts): that code,
// with every AI operation the calls run, loads after the page's own scripts, so a first visit doesn't wait for it.
// A first visit's home shows first from index.html's copy, which the app's home, or
// another page, takes over from once it shows (prerendered-home.ts). The app's text is in the
// language chosen in Settings → Language, whose catalog loads before the app renders (locale.ts).
// An address with ?settings=<id>, such as the site's Your data page links, opens Settings at
// that section, and the parameter leaves the address before the router reads it. The browser's bar
// follows the scheme the app shows (theme-color.tsx). A browser that blocks the site from storing
// data gets a page that says so in the app's place (storage-blocked.ts). After the user's first
// dagboard that computed again after an edit, a note asks once for a star or a visit to the
// Discord (star-nudge.tsx). From the user's third visit, the app asks once what they built, and
// links the answer to a form (feedback.tsx).
import '@microquant/app-shell/fonts.css';
import { preloadFonts } from '@microquant/app-shell/fonts.ts';
import { usePromptText } from '@microquant/app-shell/Prompt.tsx';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { withPreviews } from '@microquant/app-shell/home/previews.ts';
import { connectWorker } from '@microquant/backend-worker';
import { localeChoice } from '@microquant/model/core/i18n/locale';
import { openSettingsFromAddress } from '@microquant/ui-core/core/user-settings/openSettings.ts';
import { subscriberAccess, subscriberEmail } from './account/access.ts';
import { accountSignIn } from './account/account-drive.ts';
import { ACCOUNT } from './account/config.ts';
import { startAnalytics, withSaveEvents } from './analytics.ts';
import { AppProviders } from './AppProviders.tsx';
import { appBaseUrl } from './app-origin.ts';
import { driveSignIns } from './drives.ts';
import { HOME_SEGMENT, rememberDevice } from './home-path.ts';
import { startErrorReports } from './error-reports.ts';
import { localAiOn, npmSourcesOn } from './flags.ts';
import { gitSignIns } from './git-sign-in.ts';
import { giveLocalAi, openForAiApp, startOnPage } from './local-ai/started.ts';
import { StartedLocalAiPanel } from './local-ai/StartedLocalAiPanel.tsx';
import { startLocale } from './locale.ts';
import { startRelease } from './release.tsx';
import { startStarNudge } from './star-nudge.tsx';
import { startFeedback } from './feedback.tsx';
import { takeOverOnOtherPages, takeOverPrerenderedHome } from './prerendered-home.ts';
import { createAppRouter } from './router.tsx';
import { ThemeColor } from './theme-color.tsx';
import { pyodideAssets } from './pyodide-assets.ts';
import { appQueryClient as queryClient } from './query-client.ts';
import { prestartPays, prestartPyodide, pyodideLoaded, runsBricks, RUNTIMES, startMonoserverWorker } from './workers.ts';
import '@microquant/app-shell/theme.css';
import { clearAsked } from './browser-data.ts';
import { showClearBlocked } from './clear-blocked.ts';
import { showStorageBlocked, storageBlocked } from './storage-blocked.ts';

// A browser that blocks the site from storing data keeps no workspace, so the app doesn't start
if (storageBlocked()) {
  showStorageBlocked();
  await new Promise(() => {});
}

// What Settings → Privacy asked to clear, before a worker opens a database or a setting is read
if ((await clearAsked()) === 'blocked') {
  showClearBlocked();
  // The app doesn't start, so its databases stay closed for the next load to delete
  await new Promise(() => {});
}

// After the clear, so Delete your data, asked from the app, comes back to the app
rememberDevice();

if (__SENTRY_DSN__ !== null) {
  void startErrorReports({ dsn: __SENTRY_DSN__, release: __APP_VERSION__ });
}

if (__RELEASE__ !== null) {
  startRelease({ running: __RELEASE__, base: import.meta.env.BASE_URL, settled: pyodideLoaded });
}

const fonts = preloadFonts();

if (navigator.serviceWorker?.controller && prestartPays(navigator) && runsBricks(location.pathname.slice(import.meta.env.BASE_URL.length))) {
  prestartPyodide(pyodideAssets(location.href));
}
const drives = driveSignIns(appBaseUrl(), subscriberEmail());
const git = gitSignIns(appBaseUrl());
const account = subscriberAccess();
const backend = withSaveEvents(withPreviews(
  connectWorker(startMonoserverWorker(), {
    runtimes: RUNTIMES, packageSources: npmSourcesOn(), ...(drives && { drives }), ...(git && { gitSignIns: git }), ...(account && { account }),
    ...(ACCOUNT !== null && { accountDrive: accountSignIn(ACCOUNT) }),
    language: () => localeChoice().language,
  }),
));
openSettingsFromAddress();
const router = createAppRouter({ backend });
takeOverOnOtherPages(router, `${import.meta.env.BASE_URL}${HOME_SEGMENT}`, () => takeOverPrerenderedHome(usePromptText.getState()));
giveLocalAi({
  operations: backend.operations,
  navigate: (path) => openForAiApp((page) => router.history.push(page), path),
  changed: () => void queryClient.invalidateQueries(),
});
if (localAiOn()) {
  // Nothing shows if it can't load
  startOnPage()?.catch(() => undefined);
}
startStarNudge();
startFeedback();
if (__PLAUSIBLE_DOMAIN__ !== null) {
  startAnalytics({ domain: __PLAUSIBLE_DOMAIN__, router });
}

const render = () =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AppProviders backend={backend} router={router}>
        <ThemeColor />
        <StartedLocalAiPanel />
      </AppProviders>
    </StrictMode>,
  );
// Once the fonts have loaded, and a language other than English once its catalog has too
const locale = startLocale();
void Promise.all([fonts, locale?.catch(() => undefined)]).then(render);
