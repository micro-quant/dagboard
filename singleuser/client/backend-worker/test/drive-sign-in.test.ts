// The user's sign-in to the cloud drives, from the window: the sign-in's window opened at
// once, the drive's sign-in request, the sign-in page's answer on the channel, PKCE's code and its
// tokens, the sign-in kept like the AI key, the token given to the monoserver, renewed before it
// expires, and the other tabs following; Google Drive's picker, faked, for a source
// shared with the user; and the storage and sources ports' drive methods over them. A fake channel
// stands for the sign-in page, a fake fetch for the drives' token endpoints, and the contracts'
// fake gateway for the monoserver.

import { FakeGateway } from '@microquant/api-core/contract';
import { Code } from '@microquant/api-core';
import { READ_SOURCE, type SourceRead } from '@microquant/contracts/bundles';
import { serve, type Endpoint } from '@microquant/contracts/rpc';
import {
  STORAGE_DRIVE_FOLDERS, STORAGE_DRIVE_TOKEN, STORAGE_STATUS, STORAGE_SYNC, STORAGE_USE_DRIVE, type DriveProvider, type FolderStorageStatus,
} from '@microquant/contracts/storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWorkerBackend, RENEW_BEFORE_MS, RENEW_RETRY_MS, SIGN_IN_GRACE_MS, SIGN_IN_WAIT_MS, WindowDriveSignIn, type DriveSignInConfig, type SignInChannel,
  type Timers,
} from '../src/index.ts';
import { Device, type Tab } from './storage.ts';

const REDIRECT = 'https://app.example/drive-sign-in.html';
const GOOGLE: DriveSignInConfig = { clientId: 'google-client', authorize: 'https://sign-in.example/google', scope: 'drive.file', params: { include_granted_scopes: 'true' } };
const PICKER = 'https://sign-in.example/google/picker';
const ONEDRIVE: DriveSignInConfig = { clientId: 'onedrive-client', authorize: 'https://sign-in.example/onedrive', token: 'https://sign-in.example/onedrive/token', scope: 'Files.ReadWrite.AppFolder offline_access' };
const DROPBOX: DriveSignInConfig = { clientId: 'dropbox-client', authorize: 'https://sign-in.example/dropbox', token: 'https://sign-in.example/dropbox/token', scope: 'files.content.write', params: { token_access_type: 'offline' } };
const KEPT = (drive: DriveProvider) => `microquant.drive.${drive}`;

/** Timers that run as a test moves the clock. */
class ManualTimers implements Timers {
  now = Date.parse('2026-10-21T12:00:00Z');
  private next = 0;
  private readonly pending = new Map<number, { at: number; run: () => void }>();

  setTimeout(run: () => void, ms: number): unknown {
    this.next++;
    this.pending.set(this.next, { at: this.now + ms, run });
    return this.next;
  }

  clearTimeout(timer: unknown): void {
    this.pending.delete(timer as number);
  }

  /** Moves the clock by `ms`, running the timers due. */
  async advance(ms: number): Promise<void> {
    this.now += ms;
    for (const [id, { at, run }] of [...this.pending].sort(([, a], [, b]) => a.at - b.at)) {
      if (at <= this.now && this.pending.delete(id)) {
        run();
      }
    }
    await settled();
  }
}

/** The device's channels, on which the sign-in page answers every open one. */
class Channels {
  readonly open = new Set<EventTarget>();

  channel = (): SignInChannel => {
    const target = new EventTarget();
    this.open.add(target);
    return {
      addEventListener: (type, listener) => target.addEventListener(type, (event) => listener(event as Event & { data: unknown })),
      close: () => this.open.delete(target),
    };
  };

  /** Answers as the sign-in page does, with the parameters the drive sent it back with. */
  answer(data: Record<string, string>): void {
    this.open.forEach((target) => target.dispatchEvent(Object.assign(new Event('message'), { data })));
  }
}

/** The sign-in's window: the URL the port sends it to. */
class Popup {
  url?: URL;
  readonly location = { replace: (url: string) => void (this.url = new URL(url)) };
}

const settled = () => new Promise((done) => setTimeout(done, 0));

interface Setup {
  tab?: Tab;
  drives?: Partial<Record<DriveProvider, DriveSignInConfig>>;
  /** Answers the token endpoints' requests: by default, tokens. */
  tokens?: (fields: URLSearchParams) => Response | Promise<Response>;
  popup?: Popup | null;
  /** The email of the user's dagboard.ai session. */
  account?: () => Promise<string | undefined>;
}

const opened: WindowDriveSignIn[] = [];
afterEach(() => {
  opened.splice(0).forEach((signIn) => signIn.close());
});

function setUp({ tab = new Device().tab(), drives = { 'google-drive': GOOGLE, onedrive: ONEDRIVE, dropbox: DROPBOX }, tokens, popup = new Popup(), account }: Setup = {}) {
  const timers = new ManualTimers();
  const channels = new Channels();
  // The app's window, which gets the focus back as the sign-in's window closes
  const focus = new EventTarget();
  const given: [DriveProvider, string | undefined][] = [];
  const open = vi.fn<(url: string, target: string, features: string) => Popup | null>(() => popup);
  const requests: { url: string; fields: URLSearchParams }[] = [];
  let issued = 0;
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const fields = new URLSearchParams(init.body as string);
    requests.push({ url, fields });
    if (tokens) {
      return tokens(fields);
    }
    issued++;
    return Response.json({ access_token: `access-${issued}`, expires_in: 3600, refresh_token: `refresh-${issued}`, token_type: 'Bearer' });
  });
  const signIn = new WindowDriveSignIn({
    drives, redirect: REDIRECT, storage: tab, open, channel: channels.channel, fetch, now: () => timers.now, timers, account, focus,
    give: async (drive, token) => void given.push([drive, token]),
  });
  opened.push(signIn);
  return { signIn, timers, channels, given, open, popup, requests, tab, focus };
}

// Signs in to `drive` as the user does in the sign-in's window, which the drive sends back with `answer` and the request's state
async function signInWith(setup: ReturnType<typeof setUp>, drive: DriveProvider, answer: Record<string, string>) {
  const signingIn = setup.signIn.signIn(drive);
  await vi.waitFor(() => expect(setup.popup?.url).toBeDefined());
  setup.channels.answer({ ...answer, state: setup.popup!.url!.searchParams.get('state')! });
  return signingIn;
}

const base64url = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

describe('the sign-in to a cloud drive, from the window', () => {
  it("opens the sign-in's window at once, and takes Google's token from the sign-in, which it keeps like the AI key and gives the monoserver", async () => {
    const setup = setUp();
    const signingIn = setup.signIn.signIn('google-drive');
    // While the click's activation lasts
    expect(setup.open).toHaveBeenCalledWith('', 'microquant-drive-sign-in', expect.stringContaining('popup'));
    await vi.waitFor(() => expect(setup.popup!.url).toBeDefined());
    const url = setup.popup!.url!;
    expect(`${url.origin}${url.pathname}`).toBe(GOOGLE.authorize);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'google-client', redirect_uri: REDIRECT, response_type: 'token', scope: 'drive.file', state: expect.stringMatching(/^[\w-]{20,}$/),
      include_granted_scopes: 'true',
    });
    // Another sign-in's answer
    setup.channels.answer({ state: 'another', access_token: 'not-this' });
    setup.channels.answer({ state: url.searchParams.get('state')!, access_token: 'google-token', expires_in: '3599', token_type: 'Bearer' });

    await expect(signingIn).resolves.toBe(true);
    expect(setup.given).toEqual([['google-drive', 'google-token']]);
    // With the scopes it asked for, since Google's answer names none
    const kept = { access: 'google-token', expires: setup.timers.now + 3_599_000, scope: 'drive.file' };
    expect(JSON.parse(setup.tab.session.getItem(KEPT('google-drive'))!)).toEqual(kept);
    expect(JSON.parse(setup.tab.local.getItem(KEPT('google-drive'))!)).toEqual(kept);
    expect(setup.signIn.signedIn('google-drive')).toBe(true);
    expect(setup.channels.open.size).toBe(0);
    // Google's has no refresh token: the user signs in again after the hour
    await setup.timers.advance(3_600_000);
    expect(setup.requests).toEqual([]);
  });

  it.each([['onedrive', ONEDRIVE], ['dropbox', DROPBOX]] as const)(
    "signs in to %s with PKCE, and renews the token with the refresh token before it expires",
    async (drive, config) => {
      const setup = setUp();
      await expect(signInWith(setup, drive, { code: 'the-code' })).resolves.toBe(true);

      const url = setup.popup!.url!;
      expect(url.searchParams.get('response_type')).toBe('code');
      expect(url.searchParams.get('code_challenge_method')).toBe('S256');
      expect(Object.fromEntries([...url.searchParams].filter(([name]) => name in (config.params ?? {})))).toEqual(config.params ?? {});
      const [{ url: endpoint, fields }] = setup.requests;
      expect(endpoint).toBe(config.token);
      expect(Object.fromEntries(fields)).toEqual({
        client_id: config.clientId, grant_type: 'authorization_code', code: 'the-code', redirect_uri: REDIRECT, code_verifier: expect.stringMatching(/^[\w-]{43,128}$/),
      });
      const verified = base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fields.get('code_verifier')!)));
      expect(url.searchParams.get('code_challenge')).toBe(verified);
      expect(setup.given).toEqual([[drive, 'access-1']]);

      await setup.timers.advance(3_600_000 - RENEW_BEFORE_MS - 1);
      expect(setup.requests).toHaveLength(1);
      await setup.timers.advance(1);
      await vi.waitFor(() => expect(setup.given).toEqual([[drive, 'access-1'], [drive, 'access-2']]));
      expect(Object.fromEntries(setup.requests[1].fields)).toEqual({ client_id: config.clientId, grant_type: 'refresh_token', refresh_token: 'refresh-1' });
      expect(JSON.parse(setup.tab.local.getItem(KEPT(drive))!)).toMatchObject({ access: 'access-2', refresh: 'refresh-2' });
    },
  );

  it("renews a sign-in on wake once its renewal is due by the clock, which a sleeping computer's timer missed", async () => {
    const setup = setUp();
    await signInWith(setup, 'onedrive', { code: 'the-code' });
    await signInWith(setup, 'google-drive', { access_token: 'google', expires_in: '3600' });
    // Not due yet: nothing renews
    await setup.signIn.wake();
    expect(setup.requests).toHaveLength(1);

    // The computer sleeps for two hours: the clock moves on, and the timer, which doesn't count the sleep, doesn't fire
    setup.timers.now += 2 * 3_600_000;
    await setup.signIn.wake();

    expect(setup.requests.map(({ fields }) => fields.get('refresh_token'))).toEqual([null, 'refresh-1']);
    expect(setup.given).toEqual([['onedrive', 'access-1'], ['google-drive', 'google'], ['onedrive', 'access-2']]);
    // Only the next renewal waits, its late timer gone: once the clock's next renewal comes, a second wake renews again
    await setup.signIn.wake();
    expect(setup.requests).toHaveLength(2);
    setup.timers.now += 3_600_000;
    await setup.signIn.wake();
    expect(setup.requests).toHaveLength(3);
  });

  it("gives the drives that take an account hint the dagboard.ai session's email, and none without a session", async () => {
    const drives = { 'google-drive': { ...GOOGLE, hint: 'login_hint' }, onedrive: { ...ONEDRIVE, hint: 'login_hint' }, dropbox: DROPBOX };
    const hints = async (account?: () => Promise<string | undefined>) => {
      const found: Partial<Record<DriveProvider, string | null>> = {};
      for (const drive of ['google-drive', 'onedrive', 'dropbox'] as const) {
        const setup = setUp({ drives, account });
        await signInWith(setup, drive, drive === 'google-drive' ? { access_token: 't' } : { code: 'c' });
        found[drive] = setup.popup!.url!.searchParams.get('login_hint');
      }
      return found;
    };

    await expect(hints(async () => 'ada@example.com')).resolves.toEqual({ 'google-drive': 'ada@example.com', onedrive: 'ada@example.com', dropbox: null });
    await expect(hints()).resolves.toEqual({ 'google-drive': null, onedrive: null, dropbox: null });
    await expect(hints(async () => undefined)).resolves.toEqual({ 'google-drive': null, onedrive: null, dropbox: null });
    // A session that can't be read now counts as none
    await expect(hints(() => Promise.reject(new Error('offline')))).resolves.toEqual({ 'google-drive': null, onedrive: null, dropbox: null });
  });

  it('resolves false when the user refuses, starts another sign-in or never answers', async () => {
    const setup = setUp();
    await expect(signInWith(setup, 'dropbox', { error: 'access_denied' })).resolves.toBe(false);

    const first = setup.signIn.signIn('onedrive');
    const second = setup.signIn.signIn('onedrive');
    await expect(first).resolves.toBe(false);
    await vi.waitFor(() => expect(setup.channels.open.size).toBe(1));
    await setup.timers.advance(SIGN_IN_WAIT_MS);
    await expect(second).resolves.toBe(false);

    expect(setup.given).toEqual([]);
    expect(setup.channels.open.size).toBe(0);
    expect(setup.signIn.signedIn('dropbox')).toBe(false);
  });

  it('gives up soon after the app gets the focus back with no answer, so the user can sign in again at once', async () => {
    const setup = setUp();
    const focus = (type: 'focus' | 'blur') => setup.focus.dispatchEvent(new Event(type));
    const pending = async (signingIn: Promise<boolean>) => (await Promise.race([signingIn, settled().then(() => 'pending')]));

    // The user closes the sign-in's window
    const closed = setup.signIn.signIn('dropbox');
    await vi.waitFor(() => expect(setup.popup?.url).toBeDefined());
    focus('blur');
    focus('focus');
    await setup.timers.advance(SIGN_IN_GRACE_MS - 1);
    await expect(pending(closed)).resolves.toBe('pending');
    await setup.timers.advance(1);
    await expect(closed).resolves.toBe(false);
    expect(setup.channels.open.size).toBe(0);

    // The user comes back to the app for a moment, and goes back to the sign-in's window
    setup.popup!.url = undefined;
    const back = setup.signIn.signIn('dropbox');
    await vi.waitFor(() => expect(setup.popup?.url).toBeDefined());
    focus('focus');
    await setup.timers.advance(SIGN_IN_GRACE_MS - 1);
    focus('blur');
    await setup.timers.advance(SIGN_IN_WAIT_MS - SIGN_IN_GRACE_MS);
    await expect(pending(back)).resolves.toBe('pending');
    // The sign-in page answers before its window closes, and the app gets the focus back
    setup.channels.answer({ state: setup.popup!.url!.searchParams.get('state')!, code: 'c' });
    focus('focus');
    await expect(back).resolves.toBe(true);
    await setup.timers.advance(SIGN_IN_GRACE_MS);
    expect(setup.signIn.signedIn('dropbox')).toBe(true);
  });

  it("rejects where the browser blocks the window, the app doesn't offer the drive, or the drive refuses", async () => {
    await expect(setUp({ popup: null }).signIn.signIn('dropbox')).rejects.toMatchObject({
      error: { code: Code.FAILED_PRECONDITION, message: 'The browser blocked the window to sign in to Dropbox. Allow pop-ups for this site, and try again.' },
    });
    await expect(setUp({ drives: { dropbox: DROPBOX } }).signIn.signIn('onedrive')).rejects.toMatchObject({
      error: { code: Code.FAILED_PRECONDITION, message: "This app doesn't offer OneDrive" },
    });
    await expect(signInWith(setUp(), 'google-drive', { error: 'server_error', error_description: 'Try later' })).rejects.toMatchObject({
      error: { code: Code.PERMISSION_DENIED, message: "Google Drive didn't sign you in: Try later" },
    });
    const refused = setUp({ tokens: () => Response.json({ error: 'invalid_grant', error_description: 'The code expired' }, { status: 400 }) });
    await expect(signInWith(refused, 'onedrive', { code: 'old' })).rejects.toMatchObject({
      error: { code: Code.PERMISSION_DENIED, message: "OneDrive refused the app's sign-in: The code expired" },
    });
    const unreachable = setUp({ tokens: () => Promise.reject(new TypeError('Failed to fetch')) });
    await expect(signInWith(unreachable, 'dropbox', { code: 'c' })).rejects.toMatchObject({
      error: { code: Code.UNAVAILABLE, message: "The app couldn't reach Dropbox: Failed to fetch" },
    });
    expect(refused.given).toEqual([]);
  });

  it('gives the monoserver the kept token as the window starts, renewing it first where it expires soon', async () => {
    const device = new Device();
    const now = Date.parse('2026-10-21T12:00:00Z');
    device.local.set(KEPT('onedrive'), JSON.stringify({ access: 'old', expires: now + 60_000, refresh: 'refresh-0' }));
    device.local.set(KEPT('google-drive'), JSON.stringify({ access: 'google', expires: now + 1_800_000 }));
    device.local.set(KEPT('dropbox'), JSON.stringify({ access: 'expired', expires: now - 1 }));
    const setup = setUp({ tab: device.tab() });

    await setup.signIn.ready;

    expect(setup.given.sort()).toEqual([['dropbox', undefined], ['google-drive', 'google'], ['onedrive', 'access-1']]);
    expect(setup.requests.map(({ fields }) => fields.get('refresh_token'))).toEqual(['refresh-0']);
    // This tab keeps them for its session
    expect(setup.tab.session.getItem(KEPT('google-drive'))).not.toBeNull();
  });

  it('forgets a sign-in whose refresh token the drive refuses, and tries again later where it can\'t reach the drive', async () => {
    const device = new Device();
    const now = Date.parse('2026-10-21T12:00:00Z');
    device.local.set(KEPT('onedrive'), JSON.stringify({ access: 'old', expires: now + 60_000, refresh: 'refresh-0' }));
    let answer: () => Response | Promise<Response> = () => Promise.reject(new TypeError('offline'));
    const setup = setUp({ tab: device.tab(), tokens: () => answer() });

    await setup.signIn.ready;
    expect(setup.given).toEqual([['onedrive', 'old']]);
    expect(setup.signIn.signedIn('onedrive')).toBe(true);

    answer = () => Response.json({ error: 'invalid_grant' }, { status: 400 });
    await setup.timers.advance(RENEW_RETRY_MS);
    await vi.waitFor(() => expect(setup.given).toEqual([['onedrive', 'old'], ['onedrive', undefined]]));
    expect(setup.signIn.signedIn('onedrive')).toBe(false);
    expect(device.local.has(KEPT('onedrive'))).toBe(false);
  });

  it("keeps another tab's renewal when the drive refuses this tab's refresh token, which the other tab used first", async () => {
    const device = new Device();
    const now = Date.parse('2026-10-21T12:00:00Z');
    device.local.set(KEPT('onedrive'), JSON.stringify({ access: 'old', expires: now + 60_000, refresh: 'refresh-0' }));
    const renewed = { access: 'other', expires: now + 3_600_000, refresh: 'refresh-9' };
    const setup = setUp({
      tab: device.tab(),
      tokens: () => {
        // The other tab renewed it first, and this tab hasn't heard yet
        device.local.set(KEPT('onedrive'), JSON.stringify(renewed));
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      },
    });

    await setup.signIn.ready;

    expect(setup.given).toEqual([['onedrive', 'other']]);
    expect(setup.signIn.signedIn('onedrive')).toBe(true);
    expect(JSON.parse(device.local.get(KEPT('onedrive'))!)).toEqual(renewed);
    expect(JSON.parse(setup.tab.session.getItem(KEPT('onedrive'))!)).toEqual(renewed);
  });

  it("follows the other tabs' sign-ins, renewals and sign-outs", async () => {
    const device = new Device();
    const first = setUp({ tab: device.tab() });
    const second = setUp({ tab: device.tab() });

    await signInWith(first, 'dropbox', { code: 'c' });
    await vi.waitFor(() => expect(second.given).toEqual([['dropbox', 'access-1']]));
    expect(second.tab.session.getItem(KEPT('dropbox'))).toBe(first.tab.session.getItem(KEPT('dropbox')));

    await first.signIn.signOut('dropbox');
    await vi.waitFor(() => expect(second.given).toEqual([['dropbox', 'access-1'], ['dropbox', undefined]]));
    expect(first.given).toEqual([['dropbox', 'access-1'], ['dropbox', undefined]]);
    expect(second.tab.session.getItem(KEPT('dropbox'))).toBeNull();
    expect(second.signIn.signedIn('dropbox')).toBe(false);
  });
});

describe("a drive's own picker, for a source shared with the user", () => {
  // Opens the picker as a click does, and answers as the picker's page does, through the sign-in page
  async function pickWith(setup: ReturnType<typeof setUp>, answer: Record<string, string>, item?: string) {
    const picking = setup.signIn.pick('google-drive', item);
    const url = new URL(setup.open.mock.calls.at(-1)![0]);
    setup.channels.answer({ ...answer, state: url.searchParams.get('state')! });
    return { picked: await picking, url };
  }

  it('opens the picker at once, at the item a link names, and gives the folder picked, or nothing once the user closes it', async () => {
    const setup = setUp({ drives: { 'google-drive': { ...GOOGLE, picker: PICKER }, dropbox: DROPBOX } });
    expect([setup.signIn.picks('google-drive'), setup.signIn.picks('dropbox')]).toEqual([true, false]);

    const { picked, url } = await pickWith(setup, { picked: 'g1', name: 'Rates' }, 'g1');
    expect(picked).toEqual({ id: 'g1', name: 'Rates' });
    expect(setup.open).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/sign-in\.example\/google\/picker\?/), 'microquant-drive-sign-in', expect.stringContaining('popup'));
    expect(Object.fromEntries(url.searchParams)).toEqual({ redirect_uri: REDIRECT, state: expect.stringMatching(/^[\w-]{20,}$/), item: 'g1' });

    const closed = await pickWith(setup, { error: 'cancel' });
    expect(closed.picked).toBeUndefined();
    expect(closed.url.searchParams.has('item')).toBe(false);

    // The user closes the picker before it answers
    const picking = setup.signIn.pick('google-drive');
    setup.focus.dispatchEvent(new Event('focus'));
    await setup.timers.advance(SIGN_IN_GRACE_MS);
    await expect(picking).resolves.toBeUndefined();
    expect(setup.given).toEqual([]);
    expect(setup.channels.open.size).toBe(0);
  });

  it("rejects for a drive without a picker, or where the browser blocks the window", async () => {
    await expect(setUp().signIn.pick('dropbox')).rejects.toMatchObject({ error: { code: Code.FAILED_PRECONDITION } });
    await expect(setUp({ drives: { 'google-drive': { ...GOOGLE, picker: PICKER } }, popup: null }).signIn.pick('google-drive')).rejects.toMatchObject({
      error: {
        code: Code.FAILED_PRECONDITION,
        message: 'The browser blocked the window to choose a folder in Google Drive. Allow pop-ups for this site, and try again.',
      },
    });
  });
});

describe("the backend's drives", () => {
  // Two ends that deliver each other's messages as they are, a task later, as a MessagePort would
  function pair(): [Endpoint, Endpoint] {
    const targets = [new EventTarget(), new EventTarget()];
    const end = (own: EventTarget, other: EventTarget): Endpoint => ({
      postMessage: (data) => setTimeout(() => other.dispatchEvent(Object.assign(new Event('message'), { data }))),
      addEventListener: (type, listener) => own.addEventListener(type, listener),
      removeEventListener: (type, listener) => own.removeEventListener(type, listener),
    });
    return [end(targets[0], targets[1]), end(targets[1], targets[0])];
  }

  it('are there only where the app offers drives, and give the monoserver the kept token over DriveToken', async () => {
    const device = new Device();
    device.local.set(KEPT('google-drive'), JSON.stringify({ access: 'google', expires: Date.now() + 1_800_000 }));
    const tokens: unknown[] = [];
    const gateway = new FakeGateway().answer(STORAGE_DRIVE_TOKEN, ({ body }) => {
      tokens.push(body);
      return {};
    });
    const [window, monoserver] = pair();
    const stop = serve(monoserver, gateway);
    const plain = createWorkerBackend(pair()[0], { keyStorage: device.tab(), storageManager: null, folderPicker: null, page: null });
    const backend = createWorkerBackend(window, {
      keyStorage: device.tab(), storageManager: null, folderPicker: null, page: null, drives: { drives: { 'google-drive': GOOGLE }, redirect: REDIRECT },
    });
    try {
      expect(plain.drives).toBeUndefined();
      expect(backend.drives?.drives).toEqual(['google-drive']);
      await backend.drives!.ready;
      expect(tokens).toEqual([{ drive: 'google-drive', token: 'google' }]);
    } finally {
      plain.close();
      backend.close();
      stop();
    }
  });
  it("keep the workspace in a folder in a drive, signing in from a click, and sign in again to allow it", async () => {
    const device = new Device();
    const timers = new ManualTimers();
    const channels = new Channels();
    const popup = new Popup();
    // Set in the gateway's handler, where the checker doesn't follow it
    let status = { location: 'browser' } as FolderStorageStatus | { location: 'browser' };
    const tokens: unknown[] = [];
    const calls: unknown[] = [];
    const gateway = new FakeGateway()
      .answer(STORAGE_STATUS, () => status)
      .answer(STORAGE_DRIVE_TOKEN, ({ body }) => {
        tokens.push(body);
        return {};
      })
      .answer(STORAGE_DRIVE_FOLDERS, ({ body }) => ({ folders: [{ drive: (body as { drive: string }).drive, id: 'f1', name: 'reports' }] }))
      .answer(STORAGE_USE_DRIVE, ({ body }) => {
        calls.push(body);
        status = { location: 'folder', folder: 'workspace', drive: 'onedrive', access: 'granted', conflicts: 0, skipped: 0 };
        return status;
      })
      .answer(STORAGE_SYNC, () => {
        calls.push('sync');
        return status;
      });
    const [window, monoserver] = pair();
    const stop = serve(monoserver, gateway);
    let issued = 0;
    const backend = createWorkerBackend(window, {
      keyStorage: device.tab(), storageManager: null, folderPicker: null, page: null,
      drives: {
        drives: { onedrive: ONEDRIVE, dropbox: DROPBOX }, redirect: REDIRECT, open: () => popup, channel: channels.channel, now: () => timers.now, timers,
        fetch: async () => Response.json({ access_token: `access-${++issued}`, expires_in: 3600, refresh_token: 'refresh' }),
      },
    });
    const { storage } = backend;
    try {
      expect(storage.drives).toEqual([{ id: 'onedrive', name: 'OneDrive' }, { id: 'dropbox', name: 'Dropbox' }]);
      expect(storage.chooseFolder).toBeUndefined();
      expect(storage.driveSignedIn!('onedrive')).toBe(false);
      const signingIn = storage.signInDrive!('onedrive');
      await vi.waitFor(() => expect(popup.url).toBeDefined());
      channels.answer({ state: popup.url!.searchParams.get('state')!, code: 'c' });
      await expect(signingIn).resolves.toBe(true);
      expect(tokens).toEqual([{ drive: 'onedrive', token: 'access-1' }]);
      expect(storage.driveSignedIn!('onedrive')).toBe(true);
      expect(storage.driveSignedIn!('dropbox')).toBe(false);

      await expect(storage.driveFolders!('onedrive')).resolves.toEqual([{ id: 'f1', name: 'reports' }]);
      await expect(storage.useDriveFolder!('onedrive', { name: 'workspace' })).resolves.toMatchObject({
        location: 'folder', folder: { name: 'workspace', drive: { id: 'onedrive', name: 'OneDrive' }, access: 'granted' },
      });
      expect(calls).toEqual([{ drive: 'onedrive', name: 'workspace' }]);

      // The token expired, and the drive refused it
      status = { ...(status as FolderStorageStatus), access: 'prompt' };
      await expect(storage.status()).resolves.toMatchObject({ folder: { access: 'prompt' } });
      popup.url = undefined;
      const allowing = storage.allowFolder!();
      await vi.waitFor(() => expect(popup.url).toBeDefined());
      status = { ...(status as FolderStorageStatus), access: 'granted' };
      channels.answer({ state: popup.url!.searchParams.get('state')!, code: 'c2' });
      await expect(allowing).resolves.toMatchObject({ folder: { access: 'granted' } });
      expect(calls).toEqual([{ drive: 'onedrive', name: 'workspace' }, 'sync']);
      expect(tokens).toEqual([{ drive: 'onedrive', token: 'access-1' }, { drive: 'onedrive', token: 'access-2' }]);

      await storage.signOutDrive!('onedrive');
      expect(tokens.at(-1)).toEqual({ drive: 'onedrive' });
      expect(backend.drives!.signedIn('onedrive')).toBe(false);
    } finally {
      backend.close();
      stop();
    }
  });

  it('read a source from a folder in a drive by its id, and pick one in the drive\'s own picker where it has one', async () => {
    const channels = new Channels();
    const opened: string[] = [];
    const read: SourceRead = { origin: { kind: 'drive', drive: 'google-drive', id: 'g1', name: 'Rates' }, bundle: new Uint8Array([1]), skipped: [] };
    const gateway = new FakeGateway().answer(STORAGE_DRIVE_TOKEN, () => ({})).answer(READ_SOURCE, () => read);
    const [window, monoserver] = pair();
    const stop = serve(monoserver, gateway);
    const plain = createWorkerBackend(pair()[0], { keyStorage: new Device().tab(), storageManager: null, folderPicker: null, page: null });
    const backend = createWorkerBackend(window, {
      keyStorage: new Device().tab(), storageManager: null, folderPicker: null, page: null,
      drives: {
        drives: { 'google-drive': { ...GOOGLE, picker: PICKER }, dropbox: DROPBOX }, redirect: REDIRECT, channel: channels.channel,
        open: (url) => {
          opened.push(url);
          return new Popup();
        },
      },
    });
    const { sources } = backend;
    try {
      expect([plain.sources.drives, plain.sources.readDrive, plain.sources.pickDrive]).toEqual([undefined, undefined, undefined]);
      expect(sources.drives).toEqual([{ id: 'google-drive', name: 'Google Drive', picker: true }, { id: 'dropbox', name: 'Dropbox', picker: false }]);

      await expect(sources.readDrive!('google-drive', 'g1')).resolves.toEqual(read);
      expect(gateway.callsTo(READ_SOURCE).map(({ body }) => body)).toEqual([{ kind: 'drive', drive: 'google-drive', id: 'g1' }]);

      const picking = sources.pickDrive!('google-drive', 'g1');
      await vi.waitFor(() => expect(opened).toHaveLength(1));
      channels.answer({ state: new URL(opened[0]).searchParams.get('state')!, picked: 'g1', name: 'Rates' });
      await expect(picking).resolves.toEqual({ id: 'g1', name: 'Rates' });
    } finally {
      plain.close();
      backend.close();
      stop();
    }
  });
});
