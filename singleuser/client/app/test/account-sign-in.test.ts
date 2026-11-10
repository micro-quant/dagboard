// @vitest-environment jsdom
// Google's sign-in page, its flow against a fake of Firebase's redirect: it starts the
// redirect once, finishes it when Firebase brings the browser back, remembers the session and goes
// back to the app's path, says what went wrong, with a link back, and never goes anywhere but a
// path of the app. A build that offers no sign-in has no Account section in Settings.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberedSignIn, rememberSignIn } from '../src/account/config.ts';
import { runSignIn, STARTED_KEY, type RedirectAuth, type SignInPage } from '../src/account-sign-in/flow.ts';
import { APP_SETTINGS_SECTIONS } from '../src/settings-sections.tsx';

/** A page at `search`, which records where it went and what it said. */
function page(search: string, session = new Map<string, string>()) {
  const went: string[] = [];
  const said: [string, string][] = [];
  const it: SignInPage = {
    search,
    base: '/',
    replace: (path) => went.push(path),
    show: (message, path) => said.push([message, path]),
    session: {
      getItem: (key) => session.get(key) ?? null,
      setItem: (key, value) => void session.set(key, value),
      removeItem: (key) => void session.delete(key),
    },
  };
  return { it, went, said, session };
}

function redirect(result: () => Promise<{ email: string } | null>) {
  const auth = { result: vi.fn(result), start: vi.fn(async () => undefined) } satisfies RedirectAuth;
  return auth;
}

beforeEach(() => rememberSignIn(false));

describe('the sign-in page', () => {
  it("starts Google's redirect once, and marks it", async () => {
    const auth = redirect(async () => null);
    const { it: at, went, said, session } = page('?provider=google&return=%2Fsamples');
    await runSignIn(auth, at);
    expect(auth.start).toHaveBeenCalledTimes(1);
    expect(session.has(STARTED_KEY)).toBe(true);
    expect([went, said]).toEqual([[], []]);
  });

  it("finishes when Firebase brings the browser back, remembers the session, and goes back to the app's path", async () => {
    const auth = redirect(async () => ({ email: 'ada@example.com' }));
    const { it: at, went, session } = page('?provider=google&return=%2Fsamples', new Map([[STARTED_KEY, '1']]));
    await runSignIn(auth, at);
    expect(went).toEqual(['/samples']);
    expect(auth.start).not.toHaveBeenCalled();
    expect(session.has(STARTED_KEY)).toBe(false);
    expect(rememberedSignIn()).toBe(true);
  });

  it("says when a redirect it started came back with no sign-in, and doesn't start again", async () => {
    const auth = redirect(async () => null);
    const { it: at, said, went } = page('?provider=google&return=%2Fsamples', new Map([[STARTED_KEY, '1']]));
    await runSignIn(auth, at);
    expect(said).toEqual([['Sign-in didn’t finish. Try again from Settings.', '/samples']]);
    expect([went, auth.start.mock.calls.length]).toEqual([[], 0]);
    expect(rememberedSignIn()).toBe(false);
  });

  it('says when Firebase fails or the subscriber cancels, with a link back', async () => {
    for (const [code, message] of [['auth/user-cancelled', 'Sign-in was cancelled.'], ['auth/internal-error', 'Sign-in didn’t work. Try again from Settings.']]) {
      const auth = redirect(async () => Promise.reject(Object.assign(new Error('no'), { code })));
      const { it: at, said } = page('?provider=google&return=%2F');
      await runSignIn(auth, at);
      expect(said).toEqual([[message, '/']]);
      expect(auth.start).not.toHaveBeenCalled();
    }
  });

  it('goes back only to a path of the app', async () => {
    const away = ['https://evil.example/', '//evil.example/', '/\\evil.example', 'javascript:alert(1)', ''];
    const dotSegments = ['/.//evil.example/', '/a/..//evil.example', '/%2e//evil.example', '/%2E%2E//evil.example', '/./\\evil.example', '/.\\/evil.example'];
    for (const back of [...away, ...dotSegments, '/\t/evil.example', '/\n/evil.example', '/\r/evil.example', ' //evil.example']) {
      const auth = redirect(async () => ({ email: 'ada@example.com' }));
      const { it: at, went } = page(`?provider=google&return=${encodeURIComponent(back)}`);
      await runSignIn(auth, at);
      expect(went, JSON.stringify(back)).toEqual(['/']);
      const none = page(`?return=${encodeURIComponent(back)}`);
      await runSignIn(redirect(async () => null), none.it);
      expect(none.went, JSON.stringify(back)).toEqual(['/']);
    }
  });

  it('goes back to the path with its query and hash', async () => {
    const { it: at, went } = page(`?return=${encodeURIComponent('/samples?tab=sport#top')}`);
    await runSignIn(redirect(async () => null), at);
    expect(went).toEqual(['/samples?tab=sport#top']);
  });

  it('opens with no provider back to the app, and says when the build offers no sign-in', async () => {
    const none = page('?return=%2Fsamples');
    await runSignIn(redirect(async () => null), none.it);
    expect(none.went).toEqual(['/samples']);
    const unoffered = page('?provider=google&return=%2Fsamples');
    await runSignIn(null, unoffered.it);
    expect(unoffered.said).toEqual([['This build of dagboard.ai offers no sign-in.', '/samples']]);
  });
});

describe('a build that offers no sign-in', () => {
  it('has no Account section in Settings', () => {
    expect(APP_SETTINGS_SECTIONS.map(({ id }) => id)).not.toContain('account');
  });
});
