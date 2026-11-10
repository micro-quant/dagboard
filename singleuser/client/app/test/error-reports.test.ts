// @vitest-environment jsdom
// The error reports, through a transport that keeps what Sentry would get: each
// report holds only the exceptions' types and stack traces, the release and the browser, whatever
// the error's message, the page's URL, the console or the scope hold, and asks Sentry to infer no
// IP address; frames outside the app's scripts keep no URL; Settings → Privacy's switch stops them
// at once, keeps them off in this browser, and starts them again; and a browser that blocks the
// site's storage keeps them on. The errors from before Sentry's SDK has loaded go once it has.
import { createTransport, getCurrentScope, type ErrorEvent } from '@sentry/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EARLY_ERRORS, ERROR_REPORTS_KEY, errorReportsLoaded, errorReportsOn, reportError, scrubEvent, setErrorReports, startErrorReports, stopErrorReports,
} from '../src/error-reports.ts';

const DSN = 'https://0123456789abcdef@o42.ingest.us.sentry.io/4507';
const SCRIPTS = 'https://dagboard.ai/assets/';
const SECRET = 'sk-ant-secret prices of my-private-dagboard';

/** What the transport sent: each envelope's header, and its items' headers and payloads. */
let sent: { header: Record<string, unknown>; items: { header: Record<string, unknown>; payload: Record<string, unknown> }[] }[];

const transport = (options: Parameters<typeof createTransport>[0]) =>
  createTransport(options, async ({ body }) => {
    const [header, ...rest] = (typeof body === 'string' ? body : new TextDecoder().decode(body)).trim().split('\n');
    const items = [];
    for (let i = 0; i + 1 < rest.length; i += 2) {
      items.push({ header: JSON.parse(rest[i]!) as Record<string, unknown>, payload: JSON.parse(rest[i + 1]!) as Record<string, unknown> });
    }
    sent.push({ header: JSON.parse(header!) as Record<string, unknown>, items });
    return { statusCode: 200 };
  });

/** The events sent so far, once the client has sent what it has. */
async function events(): Promise<Record<string, unknown>[]> {
  await getCurrentScope().getClient()?.flush(1000);
  return sent.flatMap(({ items }) => items.filter(({ header }) => header.type === 'event').map(({ payload }) => payload));
}

const start = () => startErrorReports({ dsn: DSN, release: '0.1.0+0123456789ab', scripts: SCRIPTS, transport });

/** An error thrown in the app's scripts, at made-up places, with its message holding what must never go out. */
function appError(): Error {
  const error = new TypeError(SECRET);
  error.stack = [
    `TypeError: ${SECRET}`,
    `    at saveDagboard (${SCRIPTS}index-BW5b9q4t.js:1:2345)`,
    '    at eval (https://dagboard.ai/dagboards/my-private-dagboard:3:10)',
    `    at HTMLButtonElement.onClick (${SCRIPTS}DagboardRoute-Cq1x.js:7:89)`,
  ].join('\n');
  error.cause = new Error(`cause: ${SECRET}`);
  return error;
}

beforeEach(() => {
  sent = [];
  localStorage.clear();
  history.replaceState(null, '', '/dagboards/my-private-dagboard?subdag=secret');
});

afterEach(async () => {
  await stopErrorReports();
  vi.restoreAllMocks();
  getCurrentScope().clear();
});

describe('a report', () => {
  it('holds only the stack traces, the release and the browser, and asks Sentry to infer no IP address', async () => {
    await start();
    console.log(SECRET);
    getCurrentScope().setUser({ id: 'me', email: 'me@example.com' });
    getCurrentScope().setTag('dagboard', SECRET);
    getCurrentScope().setExtra('data', SECRET);
    getCurrentScope().addBreadcrumb({ message: SECRET });
    reportError(appError());

    const [event, ...more] = await events();
    expect(more).toEqual([]);
    expect(JSON.stringify(sent)).not.toMatch(/secret|private|me@example\.com/);
    expect(Object.keys(event!).sort()).toEqual(['event_id', 'exception', 'level', 'platform', 'release', 'request', 'sdk', 'timestamp'].sort());
    expect(event).toMatchObject({ platform: 'javascript', level: 'error', release: '0.1.0+0123456789ab', request: { headers: { 'User-Agent': navigator.userAgent } } });
    type Value = { type: string; stacktrace?: { frames: Record<string, unknown>[] }; mechanism: { type: string; handled: boolean } };
    const values = (event!.exception as { values: Value[] }).values;
    // The error and its cause
    expect(values.map(({ type }) => type).sort()).toEqual(['Error', 'TypeError']);
    expect(values.some(({ mechanism }) => mechanism.type === 'auto.app.route' && !mechanism.handled)).toBe(true);
    const thrown = values.find(({ type }) => type === 'TypeError')!;
    expect(thrown.stacktrace!.frames.map(({ filename, function: name }) => [filename, name])).toEqual([
      [`${SCRIPTS}DagboardRoute-Cq1x.js`, 'HTMLButtonElement.onClick'],
      ['<anonymous>', undefined],
      [`${SCRIPTS}index-BW5b9q4t.js`, 'saveDagboard'],
    ]);
    expect(thrown.stacktrace!.frames[2]).toEqual({ filename: `${SCRIPTS}index-BW5b9q4t.js`, function: 'saveDagboard', lineno: 1, colno: 2345, in_app: true });
    // The SDK's settings, which tell Sentry to store no IP address
    expect(event!.sdk).toMatchObject({ name: 'sentry.javascript.browser', settings: { infer_ip: 'never' } });
    expect(sent[0]!.header).not.toHaveProperty('user');
  });

  it("holds none of a message whose lines look like frames, as a brick's traceback in Chromium's stack", async () => {
    await start();
    const message = [
      'Traceback (most recent call last):',
      '  File "<brick>", line 3, in handle',
      '    prices = fetch(token="tok_secret", url="https://api.example.com/v1/prices")',
      'notes for my-private-dagboard at https://dagboard.ai/dagboards/my-private-dagboard:1:2',
      '    at privateHelper (https://dagboard.ai/dagboards/my-private-dagboard:3:4)',
    ].join('\n');
    const error = new Error(message);
    // As Chromium writes it: the name and the whole message, then the frames
    error.stack = `Error: ${message}\n    at saveDagboard (${SCRIPTS}index-BW5b9q4t.js:1:2345)`;
    reportError(error);

    const [event] = await events();
    const [value] = (event!.exception as { values: { stacktrace: { frames: Record<string, unknown>[] } }[] }).values;
    expect(value!.stacktrace.frames[0]).toEqual({ filename: `${SCRIPTS}index-BW5b9q4t.js`, function: 'saveDagboard', lineno: 1, colno: 2345, in_app: true });
    expect(JSON.stringify(sent)).not.toMatch(/secret|private|prices|fetch|notes|Helper/);
  });

  it("goes for an error the page doesn't handle too", async () => {
    await start();
    window.onerror?.(SECRET, `${SCRIPTS}index-BW5b9q4t.js`, 1, 2, appError());
    const [event] = await events();
    const values = (event!.exception as { values: { type: string; mechanism: { type: string; handled: boolean } }[] }).values;
    expect(values.map(({ type }) => type).sort()).toEqual(['Error', 'TypeError']);
    expect(values.some(({ mechanism }) => mechanism.type === 'auto.browser.global_handlers.onerror' && !mechanism.handled)).toBe(true);
    expect(JSON.stringify(sent)).not.toMatch(/secret|private/);
  });

  it('goes for the errors from before the SDK loaded, the first few, once it has', async () => {
    const loaded = start();
    expect(getCurrentScope().getClient()).toBeUndefined();
    reportError(appError());
    window.dispatchEvent(new ErrorEvent('error', { error: appError(), message: SECRET }));
    for (let i = 0; i < EARLY_ERRORS; i++) {
      // Distinct, so the SDK drops none as a repeat
      reportError(new RangeError(`${SECRET} ${i}`));
    }
    await loaded;

    const sentEvents = await events();
    expect(sentEvents).toHaveLength(EARLY_ERRORS);
    // Each with how it was caught, on the error rather than its cause
    const caught = sentEvents.slice(0, 2).map((event) =>
      (event.exception as { values: { mechanism: { type: string; handled: boolean } }[] }).values.find(({ mechanism }) => !mechanism.handled)?.mechanism.type,
    );
    expect(caught).toEqual(['auto.app.route', 'auto.browser.global_handlers.onerror']);
    expect(JSON.stringify(sent)).not.toMatch(/secret|private/);
  });

  it("keeps a frame's debug ID, which finds its source map, for the app's scripts only", () => {
    const event = {
      event_id: 'e',
      message: SECRET,
      exception: { values: [{ type: 'Error', value: SECRET, stacktrace: { frames: [{ filename: 'chrome-extension://x/y.js', vars: { a: SECRET } }] } }] },
      debug_meta: {
        images: [
          { type: 'sourcemap', code_file: `${SCRIPTS}index-BW5b9q4t.js`, debug_id: '7e3a53f8-a414-479e-9cf8-74d382739c82' },
          { type: 'sourcemap', code_file: 'chrome-extension://x/y.js', debug_id: '00000000-0000-4000-8000-000000000000' },
        ],
      },
      breadcrumbs: [{ message: SECRET }],
      request: { url: location.href },
      contexts: { trace: { trace_id: 't' } },
      user: { ip_address: '{{auto}}' },
      tags: { a: SECRET },
      extra: { b: SECRET },
      environment: 'production',
      transaction: '/dagboards/my-private-dagboard',
    } as unknown as ErrorEvent;
    expect(scrubEvent(event, SCRIPTS, 'Mozilla/5.0')).toEqual({
      type: undefined,
      event_id: 'e',
      timestamp: undefined,
      platform: undefined,
      level: undefined,
      release: undefined,
      exception: { values: [{ type: 'Error', stacktrace: { frames: [{ filename: '<anonymous>' }] } }] },
      debug_meta: { images: [{ type: 'sourcemap', code_file: `${SCRIPTS}index-BW5b9q4t.js`, debug_id: '7e3a53f8-a414-479e-9cf8-74d382739c82' }] },
      request: { headers: { 'User-Agent': 'Mozilla/5.0' } },
    });
  });
});

describe("Settings → Privacy's switch", () => {
  it('stops the reports at once, keeps them off in this browser, and turns them on again', async () => {
    await start();
    setErrorReports(false);
    expect(localStorage.getItem(ERROR_REPORTS_KEY)).toBe('off');
    expect(errorReportsOn()).toBe(false);
    reportError(appError());
    expect(await events()).toEqual([]);

    setErrorReports(true);
    expect(localStorage.getItem(ERROR_REPORTS_KEY)).toBeNull();
    reportError(appError());
    expect(await events()).toHaveLength(1);
  });

  it('starts nothing while they are off, and starts the reports once they are on, from another tab too', async () => {
    localStorage.setItem(ERROR_REPORTS_KEY, 'off');
    start();
    expect(getCurrentScope().getClient()).toBeUndefined();
    reportError(appError());

    // Another tab's Settings
    localStorage.removeItem(ERROR_REPORTS_KEY);
    window.dispatchEvent(new StorageEvent('storage', { key: ERROR_REPORTS_KEY }));
    await errorReportsLoaded();
    expect(getCurrentScope().getClient()).toBeDefined();
    reportError(appError());
    expect(await events()).toHaveLength(1);
  });

  it("keeps them on in a browser that blocks the site's storage", () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(errorReportsOn()).toBe(true);
    expect(() => setErrorReports(false)).not.toThrow();
  });
});
