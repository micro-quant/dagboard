// @vitest-environment jsdom
// Settings → Account, on the app's harness, with a build that offers sign-in, and fakes of
// Firebase Auth (the lazy sign-in module) and of the account service, so nothing calls either:
// - free use, the app and the section with no session, loads no Firebase and makes no request;
// - signing in by email loads it, remembers the session, and shows the subscriber that the
//   service answers with the ID token;
// - a new account's unverified email gets no call to the service, and a verification email that
//   fails leaves it signed in, with Resend link, and signing out clears its error;
// - a remembered session shows when the section opens, and Sign out forgets it;
// - a sign-in that ended, which Firebase refuses a token for, whoAmI's or a panel's, or signed out
//   before the section opened, shows the form with why, and is forgotten;
// - Google's sign-in goes to the sign-in page, which comes back to the app's page;
// - the service's refusal shows, and Firebase's errors show translated, never as the SDK says
//   them, with the consent page's messages;
// - "Forgot password?" sends the reset email for the email typed, or asks for one, and says the
//   same whether the account exists or not; the password policy's refusal says what it asks;
// - while the subscriber's managed AI is suspended, the statement of reasons shows, and how to
//   appeal, or that support says why, for one set by hand;
// - the address's ?settings=account, which the site's Your data page links, opens the section, and
//   leaves the address.
import { openSettingsFromAddress } from '@microquant/ui-core/core/user-settings/openSettings.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blurWhenDisabled, click, closeApp, eventually, find, openApp, openSettingsFromSidebar, press, typeInto } from './app.tsx';
import type { AccountAuth, Session } from '../src/account/types.ts';

const ACCOUNT = vi.hoisted(() => ({ apiKey: 'AIzaSyA-fake-key-0123456789', projectId: 'dagboard-test', service: 'https://api.dagboard.ai' }));

vi.mock('../src/account/config.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), ACCOUNT }));

/** The fake's accounts by email, with their password and whether the email is verified, and who is signed in. */
const fake = vi.hoisted(() => ({
  accounts: new Map<string, { password: string; verified: boolean }>(),
  current: undefined as string | undefined,
  started: 0,
  resets: [] as string[],
  /** What creating an account throws, if anything. */
  createError: undefined as unknown,
  /** What sending the verification email throws, if anything. */
  verifyError: undefined as unknown,
  /** What signing out throws, if anything. */
  signOutError: undefined as unknown,
  verifications: 0,
  /** What a token throws, if anything, once `tokens` tokens were given. */
  tokenError: undefined as unknown,
  tokens: 0,
}));

vi.mock('../src/account/firebase.ts', () => {
  const session = (email: string): Session => ({
    email,
    verified: fake.accounts.get(email)!.verified,
    // As Firebase's SDK refuses a token once the sign-in ended, and signs out first
    idToken: async () => {
      if (fake.tokenError !== undefined && fake.tokens-- <= 0) {
        fake.current = undefined;
        throw fake.tokenError;
      }
      return `token-for-${email}`;
    },
  });
  const auth: AccountAuth = {
    current: async () => (fake.current === undefined ? null : session(fake.current)),
    signInWithEmail: async (email, password) => {
      if (fake.accounts.get(email)?.password !== password) throw Object.assign(new Error('nope'), { code: 'auth/invalid-credential' });
      fake.current = email;
      return session(email);
    },
    createAccount: async (email, password) => {
      if (fake.createError !== undefined) throw fake.createError;
      fake.accounts.set(email, { password, verified: false });
      fake.current = email;
      return session(email);
    },
    sendVerification: async () => {
      if (fake.verifyError !== undefined) throw fake.verifyError;
      fake.verifications += 1;
    },
    // As a project without email enumeration protection answers an unknown email
    sendPasswordReset: async (email) => {
      fake.resets.push(email);
      if (!fake.accounts.has(email)) throw Object.assign(new Error('no user'), { code: 'auth/user-not-found' });
    },
    signOut: async () => {
      if (fake.signOutError !== undefined) throw fake.signOutError;
      fake.current = undefined;
    },
    deleteAccount: async () => undefined,
  };
  return { accountAuth: () => ((fake.started += 1), auth) };
});

const { SIGNED_IN_KEY } = await import('../src/account/config.ts');
const { navigation } = await import('../src/account/AccountSettings.tsx');

/** The requests the page made, but the app's own. */
let requests: { url: string; authorization: string | null }[];
let answer: (url: string) => Response;

beforeEach(() => {
  fake.accounts.clear();
  fake.accounts.set('ada@example.com', { password: 'right password', verified: true });
  fake.current = undefined;
  fake.started = 0;
  fake.resets = [];
  fake.createError = undefined;
  fake.verifyError = undefined;
  fake.signOutError = undefined;
  fake.verifications = 0;
  fake.tokenError = undefined;
  fake.tokens = 0;
  requests = [];
  // The service keeps no files
  answer = (url) => (url.endsWith('/v1/storage/usage') ? Response.json({ error: 'Not found' }, { status: 404 }) : Response.json({ subject: 'user:ada@example.com' }));
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith('http')) return real(input, init);
    requests.push({ url, authorization: new Headers(init?.headers).get('Authorization') });
    return answer(url);
  });
});

afterEach(() => {
  closeApp();
  vi.restoreAllMocks();
  localStorage.clear();
});

const section = () => find('[data-testid="settings-section"]');
const status = () => document.querySelector('[data-section="account"]')?.textContent;

const forgot = async () => click(await find('[data-testid="account-forgot"]'));

async function signInWithEmail(email: string, password: string, button = 'Sign in') {
  const form = await section();
  await typeInto(form.querySelector<HTMLInputElement>('input[type="email"]')!, email);
  await typeInto(form.querySelector<HTMLInputElement>('input[type="password"]')!, password);
  await click([...form.querySelectorAll('button')].find((b) => b.textContent === button)!);
}

describe('Settings → Account', () => {
  it('loads no Firebase and makes no request in free use, the section with no session included', async () => {
    await openApp('/~');
    await openSettingsFromSidebar('account');
    await eventually(async () => expect((await section()).textContent).toContain('Needed only to subscribe'));
    expect((await section()).textContent).toContain('Sign in with Google');
    expect(status()).toContain('Not signed in');
    expect(fake.started).toBe(0);
    expect(requests).toEqual([]);
  });

  it("opens from the address's ?settings=account, as the site's Your data page links it, which then leaves the address", async () => {
    history.replaceState(null, '', '/?settings=account');
    // As main.tsx does, before the app renders
    await openApp('/~', () => openSettingsFromAddress());
    await find('[data-testid="settings-section"] h4', 'Account');
    expect(document.querySelector('[data-section="account"]')?.getAttribute('aria-current')).toBe('true');
    expect(`${location.pathname}${location.search}`).toBe('/');
  });

  it('signs in by email, remembers the session, and shows the subscriber the service sees with the ID token', async () => {
    await openApp('/~');
    await openSettingsFromSidebar('account');
    await signInWithEmail('ada@example.com', 'right password');
    await eventually(async () => expect((await find('[data-testid="account-subject"]')).textContent).toContain('user:ada@example.com'));
    expect((await section()).textContent).toContain('Signed in as ada@example.com');
    // and the storage, and whether the managed AI is suspended, which it isn't
    await eventually(() =>
      expect([...requests].sort((a, b) => a.url.localeCompare(b.url))).toEqual([
        { url: 'https://api.dagboard.ai/v1/ai/credits', authorization: 'Bearer token-for-ada@example.com' },
        { url: 'https://api.dagboard.ai/v1/me', authorization: 'Bearer token-for-ada@example.com' },
        { url: 'https://api.dagboard.ai/v1/storage/usage', authorization: 'Bearer token-for-ada@example.com' },
      ]),
    );
    expect(document.querySelector('[data-testid="account-storage"]')).toBeNull();
    expect(document.querySelector('[data-testid="account-ai-suspension"]')).toBeNull();
    // The legal list has no cancellation and withdrawal document yet, so nothing offers billing
    expect(document.querySelector('[data-testid="billing-plan"]')).toBeNull();
    expect(localStorage.getItem(SIGNED_IN_KEY)).toBe('1');
    await eventually(() => expect(status()).toContain('Signed in'));
  });

  it("says what's wrong with a sign-in, and stays signed out", async () => {
    await openApp('/~');
    await openSettingsFromSidebar('account');
    await signInWithEmail('ada@example.com', 'wrong password');
    await eventually(async () => expect((await find('[data-testid="account-error"]')).textContent).toContain('Wrong email or password'));
    expect(localStorage.getItem(SIGNED_IN_KEY)).toBeNull();
    expect(requests).toEqual([]);
  });

  it('gives Sign in and Sign out back the focus that the browser took from them where they fail', async () => {
    await openApp('/~');
    await openSettingsFromSidebar('account');
    const blurred = blurWhenDisabled();
    const form = await section();
    await typeInto(form.querySelector<HTMLInputElement>('input[type="email"]')!, 'ada@example.com');
    await typeInto(form.querySelector<HTMLInputElement>('input[type="password"]')!, 'wrong password');
    const signIn = await find('[data-testid="settings-section"] button[type="submit"]', 'Sign in');
    await press(signIn);
    await find('[data-testid="account-error"]');
    expect(blurred()).toBe(1);
    await eventually(() => expect(document.activeElement).toBe(signIn));

    await typeInto(form.querySelector<HTMLInputElement>('input[type="password"]')!, 'right password');
    await click(signIn);
    const signOut = await find('[data-testid="account-signed-in"] button', 'Sign out');
    fake.signOutError = Object.assign(new Error('Firebase: Error (auth/network-request-failed).'), { code: 'auth/network-request-failed' });
    const blurredOut = blurWhenDisabled();
    await press(signOut);
    await find('[data-testid="account-error"]');
    expect(blurredOut()).toBe(1);
    await eventually(() => expect(document.activeElement).toBe(signOut));
  });

  it("asks a new account to verify its email, and doesn't call the service before", async () => {
    await openApp('/~');
    await openSettingsFromSidebar('account');
    await signInWithEmail('new@example.com', 'a new password', 'Create account');
    await eventually(async () => expect((await section()).textContent).toContain('Link sent to new@example.com'));
    expect((await section()).textContent).toContain('Verify the email to subscribe');
    expect(requests).toEqual([]);
  });

  it('keeps a new account signed in when its verification email fails, and Resend link sends it', async () => {
    fake.verifyError = Object.assign(new Error('Firebase: Error (auth/too-many-requests).'), { code: 'auth/too-many-requests' });
    await openApp('/~');
    await openSettingsFromSidebar('account');
    await signInWithEmail('new@example.com', 'a new password', 'Create account');
    const signedIn = await find('[data-testid="account-signed-in"]');
    expect(signedIn.textContent).toContain('Signed in as new@example.com');
    expect(signedIn.textContent).toContain('Verify the email to subscribe');
    expect(signedIn.textContent).not.toContain('Link sent');
    expect((await find('[data-testid="account-error"]')).textContent).toBe(
      'Account created, but the link to verify it wasn’t sent. Too many attempts. Wait a moment, then try again.',
    );
    expect(localStorage.getItem(SIGNED_IN_KEY)).toBe('1');
    await eventually(() => expect(status()).toContain('Signed in'));
    expect(status()).not.toContain('Not signed in');
    fake.verifyError = undefined;
    await click([...signedIn.querySelectorAll('button')].find((b) => b.textContent === 'Resend link')!);
    await eventually(async () => expect((await section()).textContent).toContain('Link sent to new@example.com'));
    expect(fake.verifications).toBe(1);
    expect(document.querySelector('[data-testid="account-error"]')).toBeNull();
    expect(requests).toEqual([]);
  });

  it("clears the signed-in session's error on Sign out, and shows a failed sign-out's own", async () => {
    fake.verifyError = Object.assign(new Error('Firebase: Error (auth/too-many-requests).'), { code: 'auth/too-many-requests' });
    await openApp('/~');
    await openSettingsFromSidebar('account');
    await signInWithEmail('new@example.com', 'a new password', 'Create account');
    const signedIn = await find('[data-testid="account-signed-in"]');
    expect((await find('[data-testid="account-error"]')).textContent).toContain('Account created, but the link to verify it wasn’t sent.');
    const signOut = () => click([...signedIn.querySelectorAll('button')].find((b) => b.textContent === 'Sign out')!);
    fake.signOutError = Object.assign(new Error('Firebase: Error (auth/network-request-failed).'), { code: 'auth/network-request-failed' });
    await signOut();
    await eventually(async () => expect((await find('[data-testid="account-error"]')).textContent).not.toContain('Account created'));
    expect(document.querySelector('[data-testid="account-signed-in"]')).not.toBeNull();
    fake.signOutError = undefined;
    await signOut();
    await eventually(async () => expect((await section()).textContent).toContain('Sign in with Google'));
    expect(document.querySelector('[data-testid="account-error"]')).toBeNull();
  });

  it('shows a remembered session when it opens, and Sign out forgets it', async () => {
    fake.current = 'ada@example.com';
    localStorage.setItem(SIGNED_IN_KEY, '1');
    await openApp('/~');
    await openSettingsFromSidebar('account');
    await eventually(async () => expect((await find('[data-testid="account-signed-in"]')).textContent).toContain('Signed in as ada@example.com'));
    await click([...(await section()).querySelectorAll('button')].find((b) => b.textContent === 'Sign out')!);
    await eventually(async () => expect((await section()).textContent).toContain('Sign in with Google'));
    expect(fake.current).toBeUndefined();
    expect(localStorage.getItem(SIGNED_IN_KEY)).toBeNull();
    expect(status()).toContain('Not signed in');
  });

  it('forgets a remembered session that Firebase no longer has, and says the sign-in ended', async () => {
    localStorage.setItem(SIGNED_IN_KEY, '1');
    await openApp('/~');
    await openSettingsFromSidebar('account');
    await eventually(async () => expect((await section()).textContent).toContain('Sign in with Google'));
    expect(localStorage.getItem(SIGNED_IN_KEY)).toBeNull();
    expect((await find('[data-testid="account-notice"]')).textContent).toBe('Your sign-in has ended. Sign in again.');
  });

  it.each([
    ['auth/user-token-expired', 'Your sign-in has ended. Sign in again.'],
    ['auth/user-disabled', 'This account is turned off. Contact support.'],
  ])("shows the form, saying why, once Firebase refuses a remembered session's token with %s", async (code, notice) => {
    fake.current = 'ada@example.com';
    fake.tokenError = Object.assign(new Error(`Firebase: Error (${code}).`), { code });
    localStorage.setItem(SIGNED_IN_KEY, '1');
    await openApp('/~');
    await openSettingsFromSidebar('account');
    await eventually(async () => expect((await find('[data-testid="account-notice"]')).textContent).toBe(notice));
    expect((await section()).textContent).toContain('Sign in with Google');
    expect((await section()).textContent).not.toContain('Signed in as');
    expect(document.querySelector('[data-testid="account-error"]')).toBeNull();
    expect(localStorage.getItem(SIGNED_IN_KEY)).toBeNull();
    expect(status()).toContain('Not signed in');
    expect(requests).toEqual([]);
  });

  it("shows the form once a panel's call finds the sign-in ended, after the service saw the subscriber", async () => {
    fake.current = 'ada@example.com';
    // whoAmI's token, then the storage panel's is refused
    fake.tokens = 1;
    fake.tokenError = Object.assign(new Error('Firebase: Error (auth/user-token-expired).'), { code: 'auth/user-token-expired' });
    localStorage.setItem(SIGNED_IN_KEY, '1');
    await openApp('/~');
    await openSettingsFromSidebar('account');
    await eventually(async () => expect((await find('[data-testid="account-notice"]')).textContent).toBe('Your sign-in has ended. Sign in again.'));
    expect(requests.map(({ url }) => url)).toEqual(['https://api.dagboard.ai/v1/me']);
    expect((await section()).textContent).not.toContain('Signed in as');
    expect(localStorage.getItem(SIGNED_IN_KEY)).toBeNull();
  });

  it("sends Google's sign-in to the sign-in page, which comes back to the app's page with Settings → Account open", async () => {
    const assign = vi.spyOn(navigation, 'assign').mockImplementation(() => undefined);
    await openApp('/about');
    await openSettingsFromSidebar('account');
    await click(await find('[data-testid="account-google"]'));
    expect(assign).toHaveBeenCalledWith('/account-sign-in.html?provider=google&return=%2Fabout%3Fsettings%3Daccount');
    expect(fake.started).toBe(0);
  });

  it("shows why the subscriber's managed AI is suspended, and how to appeal", async () => {
    const statement = {
      facts: 'On 23 October, 40 requests asked for malware that steals passwords.',
      automated: true,
      ground: 'TERMS',
      reference: 'Acceptable use policy, section 3: malware and attacks',
      explanation: 'Writing malware breaks the acceptable use policy.',
      redress: 'To appeal, write to abuse@example.com from your account’s email.',
    };
    answer = (url) => (url.endsWith('/v1/ai/credits') ? Response.json({ credits: {}, suspension: { since: '2026-10-24T09:00:00Z', statement } }) : Response.json({ subject: 'user:ada@example.com' }));
    fake.current = 'ada@example.com';
    localStorage.setItem(SIGNED_IN_KEY, '1');
    await openApp('/~');
    await openSettingsFromSidebar('account');
    const notice = await find('[data-testid="account-ai-suspension"]');
    for (const text of [
      'AI credits suspended',
      'Since 24 October 2026, the assistant can’t use AI credits',
      'Your own AI key still works',
      'Why: Writing malware breaks the acceptable use policy.',
      'Facts relied on: On 23 October, 40 requests asked for malware that steals passwords.',
      'The terms or acceptable use policy: Acceptable use policy, section 3: malware and attacks',
      'Automated means were used to detect this, or to decide on it.',
      'How to appeal: To appeal, write to abuse@example.com',
    ]) {
      expect(notice.textContent).toContain(text);
    }
  });

  it('says support tells why, for a suspension set by hand with no statement', async () => {
    answer = (url) => (url.endsWith('/v1/ai/credits') ? Response.json({ credits: {}, suspension: {} }) : Response.json({ subject: 'user:ada@example.com' }));
    fake.current = 'ada@example.com';
    localStorage.setItem(SIGNED_IN_KEY, '1');
    await openApp('/~');
    await openSettingsFromSidebar('account');
    const notice = await find('[data-testid="account-ai-suspension"]');
    expect(notice.textContent).toContain('The assistant can’t use AI credits');
    expect(notice.textContent).toContain('Contact support to find out why.');
  });

  it("shows the service's refusal", async () => {
    answer = () => Response.json({ error: "The token's email isn't verified" }, { status: 401 });
    await openApp('/~');
    await openSettingsFromSidebar('account');
    await signInWithEmail('ada@example.com', 'right password');
    await eventually(async () => expect((await section()).textContent).toContain("The token's email isn't verified"));
  });

  it("says Firebase's errors in the form's words, with a generic message for a code it doesn't name", async () => {
    await openApp('/~');
    await openSettingsFromSidebar('account');
    fake.createError = Object.assign(new Error('Firebase: Error (auth/user-disabled).'), { code: 'auth/user-disabled' });
    await signInWithEmail('new@example.com', 'a new password', 'Create account');
    await eventually(async () => expect((await find('[data-testid="account-error"]')).textContent).toBe('This account is turned off. Contact support.'));
    fake.createError = Object.assign(new Error('Firebase: Error (auth/quota-exceeded).'), { code: 'auth/quota-exceeded' });
    await click([...(await section()).querySelectorAll('button')].find((b) => b.textContent === 'Create account')!);
    await eventually(async () => expect((await find('[data-testid="account-error"]')).textContent).toBe('Sign-in didn’t work. Try again.'));
    expect((await section()).textContent).not.toContain('Firebase');
    expect(localStorage.getItem(SIGNED_IN_KEY)).toBeNull();
  });

  it('"Forgot password?" sends the reset email for the email typed, and says the same for an unknown one', async () => {
    await openApp('/~');
    await openSettingsFromSidebar('account');
    await typeInto((await section()).querySelector<HTMLInputElement>('input[type="email"]')!, ' ada@example.com ');
    await forgot();
    await eventually(async () => expect((await find('[data-testid="account-notice"]')).textContent).toBe('If an account exists for that email, a reset link is on its way.'));
    expect(fake.resets).toEqual(['ada@example.com']);
    await typeInto((await section()).querySelector<HTMLInputElement>('input[type="email"]')!, 'nobody@example.com');
    await forgot();
    await eventually(() => expect(fake.resets).toEqual(['ada@example.com', 'nobody@example.com']));
    expect((await find('[data-testid="account-notice"]')).textContent).toBe('If an account exists for that email, a reset link is on its way.');
    expect(document.querySelector('[data-testid="account-error"]')).toBeNull();
    expect(requests).toEqual([]);
  });

  it('"Forgot password?" asks for the email when none is typed, and sends nothing', async () => {
    await openApp('/~');
    await openSettingsFromSidebar('account');
    await forgot();
    await eventually(async () => expect((await find('[data-testid="account-error"]')).textContent).toBe('Type your email, then choose “Forgot password?” again.'));
    expect(fake.resets).toEqual([]);
    expect(fake.started).toBe(0);
  });

  it("says what the project's password policy asks for when it refuses a new account's password", async () => {
    fake.createError = Object.assign(
      new Error('Firebase: Missing password requirements: [Password must contain at least 12 characters, Password must contain a numeric character] (auth/password-does-not-meet-requirements).'),
      { code: 'auth/password-does-not-meet-requirements' },
    );
    await openApp('/~');
    await openSettingsFromSidebar('account');
    await signInWithEmail('new@example.com', 'short1', 'Create account');
    await eventually(async () => expect((await find('[data-testid="account-error"]')).textContent).toBe('The password needs at least 12 characters and a digit.'));
  });
});
