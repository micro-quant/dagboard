// The user's git host tokens in the window's storage: one per host, in this tab's
// sessionStorage, and in localStorage too while the host's Remember is on, cleared from every tab,
// and found in no other storage item, and a git server's by its URL's origin. Then the
// hosts' one-click sign-ins.

import { HOST_TOKEN_METADATA } from '@microquant/contracts/bundles';
import { Code, statusOfRejection } from '@microquant/api-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SignInChannel } from '../src/drive-sign-in.ts';
import { type GiveToken, WindowHostTokens } from '../src/host-tokens.ts';
import { Device, MemoryStorage, type Tab } from './storage.ts';

const TOKEN = 'backend-worker-test-token-for-github-0123456789';
const STORED = 'microquant.git.github.com.token';
const SETTINGS = 'microquant.git.settings';

const opened: WindowHostTokens[] = [];
afterEach(() => {
  opened.splice(0).forEach((tokens) => tokens.close());
  vi.unstubAllGlobals();
});

function open(tab?: Tab, give?: GiveToken): WindowHostTokens {
  const tokens = new WindowHostTokens(tab, give);
  opened.push(tokens);
  return tokens;
}

const has = (tab: Tab) => ({ session: tab.session.getItem(STORED) === TOKEN, device: tab.local.getItem(STORED) === TOKEN });

describe('the git host tokens in the window', () => {
  it("with Remember on, the default, are kept in the session and on the device, which a new tab reads, each host's apart", async () => {
    const device = new Device();
    const first = device.tab();
    const tokens = open(first);
    await tokens.set('github.com', { token: `  ${TOKEN}\n` });
    expect(has(first)).toEqual({ session: true, device: true });
    expect(tokens.metadata('github.com')).toEqual({ [HOST_TOKEN_METADATA]: TOKEN });
    expect(tokens.metadata('gitlab.com')).toEqual({});

    const second = device.tab();
    await expect(open(second).status('github.com')).resolves.toEqual({ set: true, remember: true });
    await expect(open(second).status('gitlab.com')).resolves.toEqual({ set: false, remember: true });
    expect(has(second)).toEqual({ session: true, device: true });
  });

  it('with Remember off, are kept for this session only, and turning it off keeps the tabs that have the token', async () => {
    const device = new Device();
    const first = device.tab();
    const tokens = open(first);
    await tokens.set('github.com', { token: TOKEN, remember: false });
    expect(has(first)).toEqual({ session: true, device: false });
    await expect(open(device.tab()).status('github.com')).resolves.toEqual({ set: false, remember: false });
    await expect(open(device.tab()).status('gitlab.com')).resolves.toEqual({ set: false, remember: true });

    await tokens.set('github.com', { remember: true });
    const second = device.tab();
    const other = open(second);
    await expect(other.status('github.com')).resolves.toEqual({ set: true, remember: true });
    await tokens.set('github.com', { remember: false });
    expect([has(first), has(second)]).toEqual(Array(2).fill({ session: true, device: false }));
    await expect(other.status('github.com')).resolves.toEqual({ set: true, remember: false });
  });

  it("cleared in one tab, are gone from every tab, and the other host's stays", async () => {
    const device = new Device();
    const [one, two] = [device.tab(), device.tab()];
    const first = open(one);
    await first.set('github.com', { token: TOKEN, remember: false });
    await first.set('gitlab.com', { token: 'backend-worker-test-token-for-gitlab' });
    const second = open(two);
    await second.set('github.com', { token: TOKEN, remember: false });

    await second.clear('github.com');
    for (const tokens of [first, second]) {
      await expect(tokens.status('github.com')).resolves.toEqual({ set: false, remember: false });
      expect(tokens.metadata('github.com')).toEqual({});
      await expect(tokens.status('gitlab.com')).resolves.toEqual({ set: true, remember: true });
    }
    expect([...device.local.keys()].sort()).toEqual(['microquant.git.gitlab.com.token', SETTINGS]);
  });

  it("set in another tab with Remember on replaces this tab's copy, and the site's storage cleared drops every one", async () => {
    const device = new Device();
    const [one, two] = [device.tab(), device.tab()];
    const first = open(one);
    const second = open(two);
    await first.set('github.com', { token: 'an-old-token' });
    await second.status('github.com');
    await first.set('github.com', { token: TOKEN });
    expect(second.metadata('github.com')).toEqual({ [HOST_TOKEN_METADATA]: TOKEN });

    device.clear();
    await expect(second.status('github.com')).resolves.toMatchObject({ set: false });

    // close() stops following the other tabs
    await first.set('github.com', { token: TOKEN });
    await second.status('github.com');
    second.close();
    await first.clear('github.com');
    expect(has(two).session).toBe(true);
  });

  it('are handed to the monoserver as the tab starts, as they are set or cleared, and as another tab changes them, and a failed hand changes nothing', async () => {
    const device = new Device();
    const [one, two] = [device.tab(), device.tab()];
    await open(one).set('gitlab.com', { token: 'backend-worker-test-token-for-gitlab' });
    const handed: [string, string | undefined][] = [];
    const give: GiveToken = async (host, token) => {
      handed.push([host, token]);
    };
    const first = open(one, give);
    expect(handed).toEqual([['gitlab.com', 'backend-worker-test-token-for-gitlab']]);

    handed.length = 0;
    await first.set('github.com', { token: TOKEN });
    await first.set('github.com', { remember: false });
    await first.clear('gitlab.com');
    expect(handed).toEqual([['github.com', TOKEN], ['gitlab.com', undefined]]);

    handed.length = 0;
    const second = open(two, () => Promise.reject(new Error('the monoserver is gone')));
    await second.set('github.com', { token: 'another-token', remember: true });
    await second.clear('github.com');
    expect(handed).toEqual([['github.com', 'another-token'], ['github.com', undefined]]);
  });

  it("are never in another item, the settings are the defaults when they can't be read, and only GitHub, GitLab and git servers by their URLs have one", async () => {
    const tab = new Device().tab();
    const tokens = open(tab);
    await tokens.set('github.com', { token: TOKEN });
    for (const store of [tab.session, tab.local]) {
      for (const [name, value] of store.items) {
        expect(value.includes(TOKEN), name).toBe(name === STORED);
      }
    }
    expect(JSON.parse(tab.local.getItem(SETTINGS)!)).toEqual({ 'github.com': { remember: true } });
    tab.local.setItem(SETTINGS, '{not json');
    await expect(tokens.status('github.com')).resolves.toEqual({ set: true, remember: true });
    tab.local.setItem(SETTINGS, JSON.stringify({ 'github.com': { remember: 'no' } }));
    await expect(tokens.status('github.com')).resolves.toEqual({ set: true, remember: true });

    for (const host of ['example.com', 'http://git.example.com', 'https://git.example.com/ada']) {
      const reason = await tokens.status(host as 'github.com').then(() => expect.unreachable('status should have failed'), (e: unknown) => e);
      await expect(statusOfRejection(reason), host).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    }
    expect(tokens.metadata('example.com' as 'github.com')).toEqual({});
  });

  it("keep a git server's token by its origin, apart from the hosts', handed to the monoserver as a tab starts, as it's set or cleared and as another tab changes it, with no push's metadata or sign-in", async () => {
    const SERVER = 'http://localhost:3000';
    const OTHER = 'https://git.example.com';
    const device = new Device();
    const [one, two] = [device.tab(), device.tab()];
    await open(one).set(SERVER, { token: 'backend-worker-test-token-for-a-server' });
    await open(one).set(OTHER, { token: 'backend-worker-test-token-for-another', remember: false });
    expect(one.local.getItem(`microquant.git.${SERVER}.token`)).toBe('backend-worker-test-token-for-a-server');
    expect(JSON.parse(one.local.getItem(SETTINGS)!)).toEqual({ [SERVER]: { remember: true }, [OTHER]: { remember: false } });

    const handed: [string, string | undefined][] = [];
    const give: GiveToken = async (host, token) => {
      handed.push([host, token]);
    };
    const first = open(one, give);
    expect(handed).toEqual([[SERVER, 'backend-worker-test-token-for-a-server'], [OTHER, 'backend-worker-test-token-for-another']]);
    await expect(first.status(SERVER)).resolves.toEqual({ set: true, remember: true });
    await expect(first.status('github.com')).resolves.toEqual({ set: false, remember: true });
    // A new tab has the remembered one alone
    await expect(open(device.tab()).status(OTHER)).resolves.toEqual({ set: false, remember: false });

    handed.length = 0;
    const second = open(two);
    await second.set(SERVER, { token: 'a-new-server-token' });
    await second.clear(OTHER);
    await first.clear(SERVER);
    expect(handed).toEqual([[SERVER, 'a-new-server-token'], [OTHER, undefined], [SERVER, undefined]]);
    await expect(second.status(SERVER)).resolves.toEqual({ set: false, remember: true });

    await first.set(SERVER, { token: 'backend-worker-test-token-for-a-server' });
    expect(first.metadata(SERVER as 'github.com')).toEqual({});
    const reason = await first.signIn(SERVER as 'github.com', 'write').then(() => expect.unreachable('signIn should have failed'), (e: unknown) => e);
    await expect(statusOfRejection(reason)).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
  });

  it("keep a private source's own token by its repo, apart from the host's, which stays the one syncs and pushes send", async () => {
    const SOURCES = 'microquant.git.sources';
    const READS = 'backend-worker-test-token-that-reads-a-source';
    const device = new Device();
    const [one, two] = [device.tab(), device.tab()];
    const handed: [string, string | undefined, string | undefined][] = [];
    const give: GiveToken = async (host, token, path) => {
      handed.push([host, token, path]);
    };
    const first = open(one, give);
    await first.set('github.com', { token: TOKEN });
    handed.length = 0;

    await first.setSource({ host: 'github.com', path: 'Acme/Secret' }, `  ${READS}\n`);
    expect(handed).toEqual([['github.com', READS, 'acme/secret']]);
    expect(has(one)).toEqual({ session: true, device: true });
    expect(first.metadata('github.com')).toEqual({ [HOST_TOKEN_METADATA]: TOKEN });
    await expect(first.status('github.com')).resolves.toEqual({ set: true, remember: true });
    expect(JSON.parse(one.local.getItem(SOURCES)!)).toEqual({ 'github.com/acme/secret': READS });

    // A new tab hands both to the monoserver, and the other tabs hear a change
    const others: typeof handed = [];
    open(two, async (host, token, path) => {
      others.push([host, token, path]);
    });
    expect(others).toEqual([['github.com', TOKEN, undefined], ['github.com', READS, 'acme/secret']]);
    others.length = 0;
    await first.setSource({ host: 'gitlab.com', path: 'team/research/rates' }, 'gitlab-reads');
    await first.setSource({ host: 'github.com', path: 'acme/secret' }, undefined);
    expect(others).toEqual([['gitlab.com', 'gitlab-reads', 'team/research/rates'], ['github.com', undefined, 'acme/secret']]);

    // Remember off keeps the host's sources in the session alone, and the host's token clears apart
    await first.set('gitlab.com', { remember: false });
    expect(one.local.getItem(SOURCES)).toBeNull();
    expect(JSON.parse(one.session.getItem(SOURCES)!)).toEqual({ 'gitlab.com/team/research/rates': 'gitlab-reads' });
    await first.clear('github.com');
    expect(JSON.parse(one.session.getItem(SOURCES)!)).toEqual({ 'gitlab.com/team/research/rates': 'gitlab-reads' });

    const refused = async (call: Promise<unknown>) =>
      (await statusOfRejection(await call.then(() => expect.unreachable('setSource should have failed'), (e: unknown) => e)))?.code;
    expect(await refused(first.setSource({ host: 'github.com', path: 'acme/secret' }, ' '))).toBe(Code.INVALID_ARGUMENT);
    expect(await refused(first.setSource({ host: 'github.com', path: 'acme' }, READS))).toBe(Code.INVALID_ARGUMENT);
    expect(await refused(first.setSource({ host: 'example.com' as 'github.com', path: 'acme/secret' }, READS))).toBe(Code.INVALID_ARGUMENT);

    // The site's storage cleared drops them
    device.clear();
    expect(JSON.parse(two.session.getItem(SOURCES) ?? '{}')).toEqual({});
  });

  it("keep a repo's own token, on GitHub, GitLab or a git server, with a Remember of its own, and never give it back", async () => {
    const SOURCES = 'microquant.git.sources';
    const OWN = 'backend-worker-test-token-of-one-repo';
    const SERVER = 'http://localhost:3000';
    const device = new Device();
    const tab = device.tab();
    const handed: [string, string | undefined, string | undefined][] = [];
    const tokens = open(tab, async (host, token, path) => {
      handed.push([host, token, path]);
    });
    await tokens.set('github.com', { token: TOKEN });
    handed.length = 0;
    const repo = { host: 'github.com', path: 'Acme/Rates' } as const;

    await expect(tokens.repoStatus(repo)).resolves.toEqual({ set: false, remember: true });
    const status = await tokens.setRepo(repo, { token: ` ${OWN} ` });
    expect(status).toEqual({ set: true, remember: true });
    expect(JSON.stringify(status)).not.toContain(OWN);
    expect(handed).toEqual([['github.com', OWN, 'acme/rates']]);
    // The same repo in any case, and the host's token stays as it was
    await expect(tokens.repoStatus({ host: 'github.com', path: 'acme/rates' })).resolves.toEqual({ set: true, remember: true });
    await expect(tokens.status('github.com')).resolves.toEqual({ set: true, remember: true });

    // Its own Remember, off, keeps it in this session alone, while the host's stays on
    await expect(tokens.setRepo(repo, { remember: false })).resolves.toEqual({ set: true, remember: false });
    expect(tab.local.getItem(SOURCES)).toBeNull();
    expect(JSON.parse(tab.session.getItem(SOURCES)!)).toEqual({ 'github.com/acme/rates': OWN });
    await expect(tokens.status('github.com')).resolves.toEqual({ set: true, remember: true });
    await expect(open(device.tab()).repoStatus(repo)).resolves.toEqual({ set: false, remember: false });
    await tokens.setRepo(repo, { remember: true });
    expect(JSON.parse(tab.local.getItem(SOURCES)!)).toEqual({ 'github.com/acme/rates': OWN });

    // A repo on a git server by its URL, whose path keeps its case
    handed.length = 0;
    await tokens.setRepo({ host: SERVER, path: 'ada/Rates.git' }, { token: 'server-repo-token' });
    expect(handed).toEqual([[SERVER, 'server-repo-token', 'ada/Rates.git']]);
    await expect(tokens.repoStatus({ host: SERVER, path: 'ada/rates.git' })).resolves.toEqual({ set: false, remember: true });
    await expect(tokens.status(SERVER)).resolves.toEqual({ set: false, remember: true });

    // Each token is in its own item alone
    for (const store of [tab.session, tab.local]) {
      for (const [name, value] of store.items) {
        expect(value.includes(OWN), name).toBe(name === SOURCES);
      }
    }

    const refused = async (call: Promise<unknown>) =>
      (await statusOfRejection(await call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e)))?.code;
    expect(await refused(tokens.setRepo(repo, { token: ' ' }))).toBe(Code.INVALID_ARGUMENT);
    expect(await refused(tokens.setRepo({ host: 'github.com', path: 'acme' }, { token: OWN }))).toBe(Code.INVALID_ARGUMENT);
    expect(await refused(tokens.setRepo({ host: SERVER, path: 'ada/../rates.git' }, { token: OWN }))).toBe(Code.INVALID_ARGUMENT);
    expect(await refused(tokens.repoStatus({ host: 'example.com' as 'github.com', path: 'acme/rates' }))).toBe(Code.INVALID_ARGUMENT);
  });

  it("send a repo's own token with the calls to that repo alone, and the host's once it's cleared, from every tab", async () => {
    const OWN = 'backend-worker-test-token-of-one-repo';
    const device = new Device();
    const [one, two] = [device.tab(), device.tab()];
    const first = open(one);
    await first.set('github.com', { token: TOKEN });
    // Kept in the session alone, which a cleared mark still reaches in the other tab
    await first.setRepo({ host: 'github.com', path: 'acme/rates' }, { token: OWN, remember: false });
    const others: [string, string | undefined, string | undefined][] = [];
    const second = open(two, async (host, token, path) => {
      others.push([host, token, path]);
    });
    await second.setRepo({ host: 'github.com', path: 'acme/rates' }, { token: OWN });

    expect(second.metadata('github.com', 'Acme/Rates')).toEqual({ [HOST_TOKEN_METADATA]: OWN });
    expect(second.metadata('github.com', 'ada/dagboards')).toEqual({ [HOST_TOKEN_METADATA]: TOKEN });
    expect(second.metadata('github.com')).toEqual({ [HOST_TOKEN_METADATA]: TOKEN });
    expect(second.metadata('gitlab.com', 'acme/rates')).toEqual({});

    others.length = 0;
    await first.clearRepo({ host: 'github.com', path: 'acme/rates' });
    await expect(second.repoStatus({ host: 'github.com', path: 'acme/rates' })).resolves.toEqual({ set: false, remember: false });
    expect(second.metadata('github.com', 'acme/rates')).toEqual({ [HOST_TOKEN_METADATA]: TOKEN });
    expect(others).toEqual([['github.com', undefined, 'acme/rates']]);
    // Its Remember stays
    await expect(first.repoStatus({ host: 'github.com', path: 'acme/rates' })).resolves.toEqual({ set: false, remember: false });
  });

  it("use the window's sessionStorage and localStorage by default, and refuse to keep a token when the browser blocks them", async () => {
    vi.stubGlobal('sessionStorage', new MemoryStorage());
    vi.stubGlobal('localStorage', new MemoryStorage());
    const tokens = open();
    await tokens.set('gitlab.com', { token: TOKEN });
    expect((globalThis.sessionStorage as unknown as MemoryStorage).getItem('microquant.git.gitlab.com.token')).toBe(TOKEN);
    expect((globalThis.localStorage as unknown as MemoryStorage).getItem('microquant.git.gitlab.com.token')).toBe(TOKEN);

    vi.unstubAllGlobals();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get: () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
    try {
      const blocked = open();
      await expect(blocked.status('github.com')).resolves.toEqual({ set: false, remember: true });
      expect(blocked.metadata('github.com')).toEqual({});
      const reason = await blocked.set('github.com', { token: TOKEN }).then(() => expect.unreachable('set should have failed'), (e: unknown) => e);
      await expect(statusOfRejection(reason)).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
      await expect(blocked.clear('github.com')).resolves.toBeUndefined();
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});

// The one-click sign-in to the git hosts: GitHub's through the account service's exchange,
// GitLab's with PKCE at its own token endpoint, read_api or api as the use asks, the sign-in's token
// in place of a pasted one and a pasted one in place of the sign-in, each handed to the monoserver,
// renewed with GitLab's redirect URI, and heard in the other tabs.
describe('the one-click sign-in to the git hosts', () => {
  const REDIRECT = 'https://app.example/git-sign-in.html';
  const EXCHANGE = 'https://api.example/v1/git/github/token';
  const INSTALL = 'https://github.com/apps/dagboard-ai/installations/new';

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

    answer(data: Record<string, string>): void {
      this.open.forEach((target) => target.dispatchEvent(Object.assign(new Event('message'), { data })));
    }
  }

  class Popup {
    url?: URL;
    readonly location = { replace: (url: string) => void (this.url = new URL(url)) };
  }

  function setUp(tab: Tab = new Device().tab(), answer: (url: string, fields: URLSearchParams) => Response = (_url, fields) =>
    Response.json({
      access_token: `access-${fields.get('grant_type')}`, token_type: 'bearer', expires_in: 7200, refresh_token: 'refresh-1',
      ...(fields.get('grant_type') === 'refresh_token' ? {} : { scope: fields.get('code') === 'read' ? 'read_api' : 'api' }),
    })) {
    let now = Date.parse('2026-10-28T12:00:00Z');
    const timers: { at: number; run: () => void }[] = [];
    const channels = new Channels();
    const popup = new Popup();
    const handed: [string, string | undefined][] = [];
    const requests: { url: string; fields: URLSearchParams }[] = [];
    const open = vi.fn(() => popup);
    const tokens = new WindowHostTokens(tab, async (host, token) => void handed.push([host, token]), {
      hosts: {
        'github.com': { clientId: 'Iv23liForTheTests', authorize: 'https://github.com/login/oauth/authorize', token: EXCHANGE, scope: '', install: INSTALL },
        'gitlab.com': {
          clientId: 'gitlab-app', authorize: 'https://gitlab.com/oauth/authorize', token: 'https://gitlab.com/oauth/token', scope: 'api',
          scopes: { read: 'read_api', write: 'api' }, refreshFields: { redirect_uri: REDIRECT },
        },
      },
      redirect: REDIRECT,
      open,
      channel: channels.channel,
      fetch: async (url, init) => {
        const fields = new URLSearchParams(init.body as string);
        requests.push({ url, fields });
        return answer(url, fields);
      },
      now: () => now,
      timers: {
        setTimeout: (run, ms) => timers.push({ at: now + ms, run }),
        clearTimeout: (timer) => {
          if (typeof timer === 'number') timers[timer - 1]!.run = () => {};
        },
      },
    });
    opened.push(tokens);
    const signIn = async (host: 'github.com' | 'gitlab.com', access: 'read' | 'write', code = access) => {
      popup.url = undefined;
      const signingIn = tokens.signIn(host, access);
      await vi.waitFor(() => expect(popup.url).toBeDefined());
      channels.answer({ code, state: popup.url!.searchParams.get('state')! });
      return signingIn;
    };
    const advance = async (ms: number) => {
      now += ms;
      for (const timer of timers.filter(({ at }) => at <= now)) {
        timer.at = Infinity;
        timer.run();
      }
      await new Promise((done) => setTimeout(done, 0));
    };
    return { tokens, popup, open, channels, handed, requests, signIn, advance };
  }

  it('offers the hosts it has a sign-in for, with where to pick the repos the GitHub App reaches, and none without', async () => {
    const { tokens } = setUp();
    expect(tokens.signIns).toEqual([{ host: 'github.com', install: INSTALL }, { host: 'gitlab.com' }]);
    await expect(tokens.status('github.com')).resolves.toEqual({ set: false, remember: true });
    const plain = open(new Device().tab());
    expect(plain.signIns).toBeUndefined();
    const reason = await plain.signIn('github.com', 'write').then(() => expect.unreachable('signIn should have failed'), (e: unknown) => e);
    await expect(statusOfRejection(reason)).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
  });

  it("connects GitHub through the exchange, with PKCE and no scope, and its token replaces the pasted one, in the monoserver and the pushes", async () => {
    const tab = new Device().tab();
    const setup = setUp(tab);
    await setup.tokens.set('github.com', { token: TOKEN });
    setup.handed.length = 0;
    const signingIn = setup.tokens.signIn('github.com', 'write');
    // At once, while the click's activation lasts
    expect(setup.open).toHaveBeenCalledWith('', 'microquant-git-sign-in', expect.stringContaining('popup'));
    await vi.waitFor(() => expect(setup.popup.url).toBeDefined());
    const asked = setup.popup.url!;
    expect(asked.origin + asked.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(asked.searchParams.get('client_id')).toBe('Iv23liForTheTests');
    expect(asked.searchParams.get('redirect_uri')).toBe(REDIRECT);
    expect(asked.searchParams.get('code_challenge_method')).toBe('S256');
    expect(asked.searchParams.has('scope')).toBe(false);
    setup.channels.answer({ code: 'the-code', state: asked.searchParams.get('state')! });
    await expect(signingIn).resolves.toEqual({ set: true, remember: true, connected: 'write' });

    expect(setup.requests).toHaveLength(1);
    expect(setup.requests[0]!.url).toBe(EXCHANGE);
    expect(Object.fromEntries(setup.requests[0]!.fields)).toEqual({
      client_id: 'Iv23liForTheTests', grant_type: 'authorization_code', code: 'the-code', redirect_uri: REDIRECT, code_verifier: expect.stringMatching(/^[\w-]{43,}$/),
    });
    expect(setup.handed.at(-1)).toEqual(['github.com', 'access-authorization_code']);
    expect(setup.tokens.metadata('github.com')).toEqual({ [HOST_TOKEN_METADATA]: 'access-authorization_code' });
    // The pasted token is gone, and the sign-in is kept apart from the tokens pasted
    expect(has(tab)).toEqual({ session: false, device: false });
    expect(JSON.parse(tab.local.getItem('microquant.git.sign-in.github.com')!)).toMatchObject({ access: 'access-authorization_code', refresh: 'refresh-1' });
  });

  it('asks GitLab for read_api to read a source, and api to sync or push, which a second sign-in widens to', async () => {
    const setup = setUp();
    await expect(setup.signIn('gitlab.com', 'read')).resolves.toEqual({ set: true, remember: true, connected: 'read' });
    expect(setup.popup.url!.searchParams.get('scope')).toBe('read_api');
    expect(setup.requests[0]!.url).toBe('https://gitlab.com/oauth/token');
    await expect(setup.signIn('gitlab.com', 'write')).resolves.toEqual({ set: true, remember: true, connected: 'write' });
    expect(setup.popup.url!.searchParams.get('scope')).toBe('api');
  });

  it("renews GitLab's token before it expires, with its redirect URI, and keeps what it may do", async () => {
    const setup = setUp();
    await setup.signIn('gitlab.com', 'read');
    await setup.advance(7200_000 - 4 * 60_000);
    expect(Object.fromEntries(setup.requests.at(-1)!.fields)).toEqual({
      client_id: 'gitlab-app', grant_type: 'refresh_token', refresh_token: 'refresh-1', redirect_uri: REDIRECT,
    });
    expect(setup.handed.at(-1)).toEqual(['gitlab.com', 'access-refresh_token']);
    await expect(setup.tokens.status('gitlab.com')).resolves.toEqual({ set: true, remember: true, connected: 'read' });
  });

  it('gives way to a token pasted, and both go with Remove token, from the monoserver too', async () => {
    const setup = setUp();
    await setup.signIn('github.com', 'write');
    await expect(setup.tokens.set('github.com', { token: TOKEN })).resolves.toEqual({ set: true, remember: true });
    expect(setup.handed.at(-1)).toEqual(['github.com', TOKEN]);
    expect(setup.tokens.metadata('github.com')).toEqual({ [HOST_TOKEN_METADATA]: TOKEN });

    await setup.signIn('github.com', 'write');
    await setup.tokens.clear('github.com');
    await expect(setup.tokens.status('github.com')).resolves.toEqual({ set: false, remember: true });
    expect(setup.handed.at(-1)).toEqual(['github.com', undefined]);
    expect(setup.tokens.metadata('github.com')).toEqual({});
  });

  it('keeps the pasted token when the user refuses, and the host refusing the code rejects', async () => {
    const tab = new Device().tab();
    const setup = setUp(tab, () => Response.json({ error: 'invalid_grant', error_description: 'GitHub refused the sign-in' }, { status: 400 }));
    await setup.tokens.set('github.com', { token: TOKEN });
    const refusing = setup.tokens.signIn('github.com', 'write');
    await vi.waitFor(() => expect(setup.popup.url).toBeDefined());
    setup.channels.answer({ error: 'access_denied', state: setup.popup.url!.searchParams.get('state')! });
    await expect(refusing).resolves.toBeUndefined();
    const reason = await setup.signIn('github.com', 'write').then(() => expect.unreachable('signIn should have failed'), (e: unknown) => e);
    await expect(statusOfRejection(reason)).resolves.toMatchObject({ code: Code.PERMISSION_DENIED, message: expect.stringContaining('GitHub refused') });
    expect(has(tab)).toEqual({ session: true, device: true });
    await expect(setup.tokens.status('github.com')).resolves.toEqual({ set: true, remember: true });
  });

  it("with the host's Remember off, keeps the sign-in in this tab only, and turning Remember off takes it off the device, not from the tabs that have it", async () => {
    const SIGNED_IN = 'microquant.git.sign-in.gitlab.com';
    const device = new Device();
    const [one, two] = [device.tab(), device.tab()];
    const first = setUp(one);
    await first.tokens.set('gitlab.com', { remember: false });
    await expect(first.signIn('gitlab.com', 'write')).resolves.toEqual({ set: true, remember: false, connected: 'write' });
    expect(one.session.getItem(SIGNED_IN)).not.toBeNull();
    expect(one.local.getItem(SIGNED_IN)).toBeNull();
    const fresh = setUp(device.tab());
    await expect(fresh.tokens.status('gitlab.com')).resolves.toEqual({ set: false, remember: false });
    expect(fresh.tokens.metadata('gitlab.com')).toEqual({});
    // Renewed, it stays off the device
    await first.advance(7200_000);
    await vi.waitFor(() => expect(first.handed.at(-1)).toEqual(['gitlab.com', 'access-refresh_token']));
    expect(one.local.getItem(SIGNED_IN)).toBeNull();

    // Remember on puts this tab's sign-in on the device, which a new tab reads
    await first.tokens.set('gitlab.com', { remember: true });
    const second = setUp(two);
    await expect(second.tokens.status('gitlab.com')).resolves.toEqual({ set: true, remember: true, connected: 'write' });

    // Turning it off while connected
    await first.tokens.set('gitlab.com', { remember: false });
    expect(one.local.getItem(SIGNED_IN)).toBeNull();
    for (const tab of [first, second]) {
      await expect(tab.tokens.status('gitlab.com')).resolves.toEqual({ set: true, remember: false, connected: 'write' });
      expect(tab.tokens.metadata('gitlab.com')).toEqual({ [HOST_TOKEN_METADATA]: 'access-refresh_token' });
    }
    await expect(setUp(device.tab()).tokens.status('gitlab.com')).resolves.toEqual({ set: false, remember: false });

    // A copy the device kept from before, with Remember off, is no sign-in, and goes
    const stale = device.tab();
    stale.local.setItem(SIGNED_IN, one.session.getItem(SIGNED_IN)!);
    await expect(setUp(stale).tokens.status('gitlab.com')).resolves.toEqual({ set: false, remember: false });
    expect(stale.local.getItem(SIGNED_IN)).toBeNull();
    await expect(first.tokens.status('gitlab.com')).resolves.toEqual({ set: true, remember: false, connected: 'write' });
  });

  it('is heard in the other tabs, which hand the monoserver its token in place of the pasted one', async () => {
    const device = new Device();
    const [one, two] = [device.tab(), device.tab()];
    const first = setUp(one);
    await first.tokens.set('github.com', { token: TOKEN });
    const second = setUp(two);
    await first.signIn('github.com', 'write');
    await vi.waitFor(() => expect(second.handed.at(-1)).toEqual(['github.com', 'access-authorization_code']));
    await expect(second.tokens.status('github.com')).resolves.toEqual({ set: true, remember: true, connected: 'write' });
    await first.tokens.clear('github.com');
    await vi.waitFor(() => expect(second.handed.at(-1)).toEqual(['github.com', undefined]));
  });
});
