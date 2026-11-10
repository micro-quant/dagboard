// Error reports: when the build names a Sentry DSN (vite/reports.ts), the page
// sends Sentry each error it doesn't handle, and each error a route's page catches, scrubbed down
// to what the app's network policy allows: the exceptions' types and stack traces, the release and the
// browser. A report has no message, breadcrumb, page URL, user, IP address, session or context,
// so no brick code, data, results or AI key, which can all reach an error's message; and a frame
// keeps its URL and function name only in the app's own scripts. Sentry's own setting, which the SDK sends with
// every report, has it store no IP address. Settings → Privacy turns the reports off, in this
// browser, at once (privacy-settings.tsx). Only the page reports: the workers' errors come to it
// as the calls' answers.
//
// The SDK loads in a chunk of its own (sentry-client.ts), after the page's own scripts, so the first
// visit's JavaScript stays within its budget with the reports on. Until it has loaded, the
// page keeps the errors it doesn't handle and those a route catches, the first few, and they go once
// it has. With no DSN, as in dev and the tests, nothing starts and the bundle drops the SDK.
import type { BrowserClient, BrowserOptions, ErrorEvent, Exception, StackFrame } from '@sentry/browser';
import { useSyncExternalStore } from 'react';

/** Where this browser keeps the user's choice: `off`, or nothing for on. */
export const ERROR_REPORTS_KEY = 'microquant.errorReports';

/** Whether this build sends error reports at all. */
export const SENDS_ERROR_REPORTS = __SENTRY_DSN__ !== null;

/** Whether the user lets the app send error reports, in this browser: on unless turned off. */
export function errorReportsOn(): boolean {
  try {
    return localStorage.getItem(ERROR_REPORTS_KEY) !== 'off';
  } catch {
    // A browser that blocks the site's storage keeps the default
    return true;
  }
}

const listeners = new Set<() => void>();

/** Turns error reports on or off in this browser, at once. */
export function setErrorReports(on: boolean) {
  try {
    if (on) {
      localStorage.removeItem(ERROR_REPORTS_KEY);
    } else {
      localStorage.setItem(ERROR_REPORTS_KEY, 'off');
    }
  } catch {
    // A browser that blocks the site's storage keeps the default
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab's Settings
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/** Whether error reports are on, which renders again when Settings here or in another tab changes it. */
export function useErrorReports(): boolean {
  return useSyncExternalStore(subscribe, errorReportsOn);
}

/** A frame's URL outside the app's scripts, such as eval's or an extension's, which could be a page's URL. */
const ELSEWHERE = '<anonymous>';

/**
 * What a report keeps of a frame: its URL and function name in the app's scripts only. Chromium's
 * stack starts with the error's whole message, and the SDK reads a frame from each of its lines that
 * looks like one, such as a line of a brick's traceback that holds a URL, so a frame outside the
 * app's scripts may be text from the message, which keeps neither.
 */
function scrubFrame({ filename, function: name, lineno, colno, in_app }: StackFrame, scripts: string): StackFrame {
  const ours = filename?.startsWith(scripts) === true;
  return {
    filename: ours ? filename : ELSEWHERE,
    ...(ours && name !== undefined && { function: name }),
    ...(lineno !== undefined && { lineno }),
    ...(colno !== undefined && { colno }),
    ...(in_app !== undefined && { in_app }),
  };
}

const scrubException = ({ type, stacktrace, mechanism }: Exception, scripts: string): Exception => ({
  ...(type !== undefined && { type }),
  ...(stacktrace?.frames && { stacktrace: { frames: stacktrace.frames.map((frame) => scrubFrame(frame, scripts)) } }),
  ...(mechanism && { mechanism: { type: mechanism.type, handled: mechanism.handled } }),
});

/**
 * What a report keeps of `event`: each exception's type, how it was caught and its stack trace,
 * with the URLs of the app's scripts under `scripts` only; their debug IDs, which find their source
 * maps (vite/source-maps.ts); the release; and the browser, as its user agent.
 */
export function scrubEvent(event: ErrorEvent, scripts: string, userAgent = navigator.userAgent): ErrorEvent {
  const images = (event.debug_meta?.images ?? []).flatMap((image) =>
    image.type === 'sourcemap' && image.code_file.startsWith(scripts) ? [{ type: image.type, code_file: image.code_file, debug_id: image.debug_id }] : [],
  );
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: event.platform,
    level: event.level,
    release: event.release,
    exception: { values: (event.exception?.values ?? []).map((exception) => scrubException(exception, scripts)) },
    ...(images.length > 0 && { debug_meta: { images } }),
    request: { headers: { 'User-Agent': userAgent } },
  };
}

interface ErrorReportsOptions {
  /** Sentry's DSN, which the build names. */
  dsn: string;
  /** The app's version, or the release's build. */
  release: string;
  /** Where the app's scripts are: `<origin><base>assets/`. Default: the page's. */
  scripts?: string;
  /** How reports go out. Default: Sentry's fetch transport. */
  transport?: BrowserOptions['transport'];
}

let client: BrowserClient | undefined;
/** The SDK's load, from startErrorReports() until it's loaded or stopErrorReports(). */
let loading: Promise<void> | undefined;
/** Stops waiting for Settings → Privacy to turn the reports on. */
let waiting: (() => void) | undefined;

/** How many errors the page keeps while the SDK loads. */
export const EARLY_ERRORS = 10;

/** An error from before the SDK loaded, and how it was caught, as the SDK names it. */
interface EarlyError {
  error: unknown;
  mechanism: string;
}

/** The errors from before the SDK loaded, which go once it has. */
const early: EarlyError[] = [];

function keep(error: unknown, mechanism: string) {
  if (early.length < EARLY_ERRORS) {
    early.push({ error, mechanism });
  }
}

const capture = (on: BrowserClient, { error, mechanism }: EarlyError) =>
  // As the SDK's captureException() hints it, so its causes go too
  on.captureException(error, { originalException: error, mechanism: { type: mechanism, handled: false } });

function start(options: ErrorReportsOptions): Promise<void> {
  const scripts = options.scripts ?? new URL(`${import.meta.env.BASE_URL}assets/`, location.href).href;
  // The SDK's global handlers take over once it has loaded
  const onError = (event: globalThis.ErrorEvent) => keep(event.error, 'auto.browser.global_handlers.onerror');
  const onRejection = (event: PromiseRejectionEvent) => keep(event.reason, 'auto.browser.global_handlers.onunhandledrejection');
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  const load: Promise<void> = import('./sentry-client.ts')
    .then(({ startSentryClient }) => {
      // Stopped while it loaded
      if (loading !== load) {
        return;
      }
      client = startSentryClient({
        dsn: options.dsn,
        release: options.release,
        ...(options.transport && { transport: options.transport }),
        // Settings → Privacy applies at once, to what's still to go
        beforeSend: (event) => (errorReportsOn() ? scrubEvent(event, scripts) : null),
      });
      early.splice(0).forEach((it) => capture(client!, it));
    })
    // Without the SDK, as offline before the release is cached, the page sends nothing
    .catch(() => undefined)
    .finally(() => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      early.length = 0;
    });
  loading = load;
  return load;
}

/**
 * Starts the error reports, unless Settings → Privacy has them off, in which case they start when
 * it turns them on. It's idempotent. It resolves once the SDK has loaded, or at once while the
 * reports are off.
 */
export function startErrorReports(options: ErrorReportsOptions): Promise<void> {
  if (loading !== undefined) {
    return loading;
  }
  if (client !== undefined || waiting !== undefined) {
    return Promise.resolve();
  }
  if (errorReportsOn()) {
    return start(options);
  }
  // Here or in another tab
  waiting = subscribe(() => {
    if (errorReportsOn()) {
      waiting?.();
      waiting = undefined;
      void start(options);
    }
  });
  return Promise.resolve();
}

/** The SDK's load, once the reports have started, for the tests. */
export const errorReportsLoaded = (): Promise<void> => loading ?? Promise.resolve();

/** Reports `error`, which a route's page caught and shows (router.tsx), if the reports are on. */
export function reportError(error: unknown) {
  if (client !== undefined) {
    capture(client, { error, mechanism: 'auto.app.route' });
  } else if (loading !== undefined) {
    keep(error, 'auto.app.route');
  }
}

/** Stops the reports, as a new page has them, for the tests. */
export async function stopErrorReports() {
  waiting?.();
  waiting = undefined;
  loading = undefined;
  early.length = 0;
  const closing = client;
  client = undefined;
  if (closing !== undefined) {
    const { stopSentryClient } = await import('./sentry-client.ts');
    await stopSentryClient(closing);
  }
}
