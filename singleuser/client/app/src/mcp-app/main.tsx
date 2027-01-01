// The app's entry in an AI client's frame, which the build writes at fixed names under
// mcp-app/ (APP_ENTRY, APP_STYLES) and the UI resource's page loads from the app's files. The page
// is the client's, at its sandbox origin, so the app finds its files from its modules' URLs and
// starts its workers and frames as that page allows (app-origin.ts, foreign-page.ts). It starts the
// monoserver at once, connects to the client (bridge.ts), and renders the app with the frame's
// slots, which leave out the app's own assistant, the client's theme, and the call panel; then it
// runs the call the client shows it for (runner.ts). The routes are in memory, since the frame has
// no address bar, from the dagboards' list. There's no Service Worker, which only the client's
// origin could register, and no Pyodide prestart, since the call starts what it needs. As on its
// page, the fonts are the app's own files (fonts.css), theme.css has its theme's colours,
// and a save after a compute keeps the dagboard's picture (app-shell's home/previews.ts).
// Beside the connection, it checks that the client's frame can run bricks (support.ts):
// where it can't, the frame shows the link that opens the call in the app in place of the app, and
// the model gets it too (runner.ts `cantRun`). A link that leads outside the router, such as the
// site's gallery, docs or legal documents, opens on the app's host in the user's browser, so the
// frame keeps the app (outside-links.ts).
import '@microquant/app-shell/fonts.css';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { t } from '@microquant/model/core/i18n/locale';
import { tNodes } from '@microquant/ui-kit/core/i18n/useT.ts';
import { connectWorker } from '@microquant/backend-worker';
import type { Backend } from '@microquant/api-core';
import { withPreviews } from '@microquant/app-shell/home/previews.ts';
import { APP_ROOT_ID } from '@microquant/contracts/mcp-app';
import { createMemoryHistory } from '@tanstack/react-router';
import { AppProviders } from '../AppProviders.tsx';
import { createAppRouter } from '../router.tsx';
import { FRAME_SHELL_SLOTS } from '../shell-slots.ts';
import { hostsFrame, RUNTIMES, startMonoserverWorker } from '../workers.ts';
import { messageOf } from '../errors.ts';
import { APP_BASE } from '../app-origin.ts';
import { APP_DISPLAY_MODES, connectToHost, type HostBridge, type HostContext } from './bridge.ts';
import { CallPanel } from './CallPanel.tsx';
import { CantRunFrame } from './CantRunHere.tsx';
import { keepLinksInFrame } from './outside-links.ts';
import { createCalls } from './runner.ts';
import { frameProblem } from './support.ts';
import '@microquant/app-shell/theme.css';

/** The app's height in the conversation, at most the client's. */
const INLINE_HEIGHT = 640;

/** The height of what the frame shows in place of the app where it can't run bricks. */
const CANT_RUN_HEIGHT = 160;

/** The page the frame opens at. */
const START_PAGE = '/dagboards';

// The client is the assistant, so nothing in the frame sets an AI key (FRAME_SHELL_SLOTS), and it
// has no conversion of code, which needs one. A cross-origin frame can't pick a folder, so the
// workspace stays in the browser.
const worker = connectWorker(startMonoserverWorker(), { runtimes: RUNTIMES, folderPicker: null });
const backend: Backend = withPreviews({ ...worker, codeImport: undefined });
const router = createAppRouter({ backend, history: createMemoryHistory({ initialEntries: [START_PAGE] }) });
// The hosted endpoint's account: its app-only tools, through the client once it's connected
let connected: (bridge: HostBridge) => void;
const bridged = new Promise<HostBridge>((resolve) => (connected = resolve));
const calls = createCalls({
  operations: worker.operations,
  navigate: (path) => router.history.push(path),
  account: {
    server: async (name, args) => (await bridged).callServerTool(name, args),
    functions: backend.functionCatalog,
    runtimes: backend.runtimeCatalog,
  },
});
const root = createRoot(document.getElementById(APP_ROOT_ID)!);
const problem = frameProblem({ hosts: hostsFrame() }).catch((error: unknown) => `the frame's check failed: ${messageOf(error)}`);

/** Tells the client the app's size in the conversation; in full screen the client sizes it. */
function reportSize(bridge: HostBridge, context: HostContext) {
  if (context.displayMode === 'fullscreen') {
    return;
  }
  const height = Math.min(INLINE_HEIGHT, context.containerDimensions?.maxHeight ?? INLINE_HEIGHT);
  bridge.sizeChanged({ width: document.documentElement.clientWidth, height });
}

function FrameApp({ bridge }: { bridge: HostBridge }) {
  const [context, setContext] = useState(bridge.context());
  useEffect(() => bridge.onContextChanged(setContext), [bridge]);
  useEffect(() => {
    reportSize(bridge, context);
    const resized = () => reportSize(bridge, bridge.context());
    window.addEventListener('resize', resized);
    return () => window.removeEventListener('resize', resized);
  }, [bridge, context]);

  const mode = context.displayMode ?? 'inline';
  const other = mode === 'fullscreen' ? 'inline' : 'fullscreen';
  const offered = (context.availableDisplayModes ?? []).includes(other) && APP_DISPLAY_MODES.includes(other);
  return (
    <AppProviders backend={backend} router={router} slots={FRAME_SHELL_SLOTS} forcedTheme={context.theme}>
      <CallPanel
        calls={calls}
        host={bridge.host.name || t('The AI client')}
        display={{
          mode,
          ...(offered && { other }),
          request: (wanted) => void bridge.requestDisplayMode(wanted).catch((error: unknown) => console.warn('The AI client kept its display mode', error)),
        }}
      />
    </AppProviders>
  );
}

// The app's name, the same in every language
const APP_NAME = 'dagboard.ai';

function NotInAClient({ reason }: { reason: string }) {
  return (
    <p style={{ fontFamily: 'system-ui, sans-serif', padding: '1rem' }}>
      {reason} {tNodes('Open {app} instead.', { app: <a href="https://dagboard.ai/~">{APP_NAME}</a> })}
    </p>
  );
}

connectToHost({ appInfo: { name: 'dagboard.ai', version: __APP_VERSION__ }, tools: calls.tools }).then(
  async (bridge) => {
    connected(bridge);
    bridge.onTeardown(() => worker.close());
    const reason = await problem;
    if (reason !== undefined) {
      worker.close();
      root.render(
        <StrictMode>
          <CantRunFrame calls={calls} bridge={bridge} />
        </StrictMode>,
      );
      bridge.sizeChanged({ width: document.documentElement.clientWidth, height: CANT_RUN_HEIGHT });
      return calls.cantRun(bridge, reason);
    }
    keepLinksInFrame({ router, base: APP_BASE, open: (url) => bridge.openLink(url) });
    root.render(
      <StrictMode>
        <FrameApp bridge={bridge} />
      </StrictMode>,
    );
    return calls.runShown(bridge);
  },
  (error: unknown) => {
    worker.close();
    root.render(<NotInAClient reason={messageOf(error)} />);
  },
);
