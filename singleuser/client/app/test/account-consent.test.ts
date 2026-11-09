// @vitest-environment jsdom
// OAuth's consent on the sign-in page, its flow and its DOM against fakes of Firebase Auth
// and of the account service: it offers Google, GitHub and an email, starts a redirect only when
// asked, shows the client's name as text, the scopes and where the browser goes back to, sends the
// decision with the user's ID token, and goes only to the http or https URL the service answered.
// It never asks with an unverified email, and says what went wrong, with the way back the service gave.
// A sign-in that Firebase says has ended offers the sign-in again, with why.
// "Forgot password?" sends the reset email for the email typed, the same notice for any.
import { OAUTH_ROUTES, OAUTH_SCOPE_TEXT } from '@microquant/contracts/account-oauth';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberedSignIn, rememberSignIn } from '../src/account/config.ts';
import type { Session } from '../src/account/types.ts';
import { CONSENT_STARTED_KEY, runConsent, type ConsentAuth } from '../src/account-sign-in/consent.ts';
import { consentView } from '../src/account-sign-in/consent-view.ts';

const SERVICE = 'https://api.dagboard.ai';
const REQUEST = {
  response_type: 'code',
  client_id: 'client-1',
  redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
  scope: 'dagboards.read bricks.read',
  state: 'st-1',
  code_challenge: 'c'.repeat(43),
  code_challenge_method: 'S256',
  resource: 'https://api.dagboard.ai/mcp',
};
const SEARCH = `?${new URLSearchParams({ oauth: 'authorize', ...REQUEST })}`;
const ASKED = { client: { name: 'Claude' }, scopes: ['dagboards.read', 'bricks.read'], redirectHost: 'claude.ai' };
const CODE_BACK = 'https://claude.ai/api/mcp/auth_callback?code=mqc.a.b&state=st-1&iss=https%3A%2F%2Fapi.dagboard.ai';

const ada = (verified = true): Session => ({ email: 'ada@example.com', verified, idToken: async () => 'ada-id-token' });

function fakeAuth(user: Session | null = null) {
  let current = user;
  const auth = {
    finish: vi.fn(async () => undefined),
    current: vi.fn(async () => current),
    start: vi.fn(async () => undefined),
    signInWithEmail: vi.fn(async () => {
      current = ada();
      return current;
    }),
    sendPasswordReset: vi.fn(async (email: string) => void email),
    signOut: vi.fn(async () => {
      current = null;
    }),
  } satisfies ConsentAuth;
  return auth;
}

/** The service's fake: each route's status and body, and the calls it had. */
function fakeService(answers: Partial<Record<string, [number, unknown]>> = {}) {
  const calls: { path: string; body: unknown; authorization: string | null }[] = [];
  const answer = { [OAUTH_ROUTES.request]: [200, ASKED], [OAUTH_ROUTES.decision]: [200, { redirect: CODE_BACK }], ...answers } as Record<string, [number, unknown]>;
  const fetch = vi.fn(async (url: URL | RequestInfo, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    calls.push({ path, body: JSON.parse(String(init?.body)), authorization: new Headers(init?.headers).get('authorization') });
    const [status, body] = answer[path] ?? [404, { error: 'Not found' }];
    return new Response(JSON.stringify(body), { status });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

/** The button whose text is `name`: it throws when there's none. */
const button = (root: HTMLElement, name: string) => {
  const found = [...root.querySelectorAll('button')].find((one) => one.textContent === name);
  if (found === undefined) throw new Error(`No button ${name}`);
  return found;
};
const alert = (root: HTMLElement) => root.querySelector('[role=alert]')?.textContent;

const settle = () => new Promise((done) => setTimeout(done, 0));

function setUp(auth: ConsentAuth | null, service = fakeService(), session = new Map<string, string>(), search = SEARCH) {
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const went: string[] = [];
  const run = runConsent(auth, {
    search,
    service: SERVICE,
    view: consentView(root, '/', (url) => went.push(url)),
    session: {
      getItem: (key) => session.get(key) ?? null,
      setItem: (key, value) => void session.set(key, value),
      removeItem: (key) => void session.delete(key),
    },
    fetch: service.fetch,
  });
  return { root, went, run, session, service };
}

beforeEach(() => rememberSignIn(false));

describe("OAuth's consent", () => {
  it('offers Google, GitHub and an email, and starts a redirect only when asked', async () => {
    const auth = fakeAuth();
    const { root, run, session } = setUp(auth);
    await run;
    expect(auth.start).not.toHaveBeenCalled();
    for (const name of ['Continue with Google', 'Continue with GitHub', 'Sign in with email']) expect(button(root, name)).toBeTruthy();
    button(root, 'Continue with GitHub').click();
    expect(auth.start).toHaveBeenCalledWith('github');
    expect(session.has(CONSENT_STARTED_KEY)).toBe(true);
    expect((button(root, 'Continue with Google') as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows a label above each of the email form’s fields, which names it', async () => {
    const { root, run } = setUp(fakeAuth());
    await run;
    const named = (selector: string) => {
      const input = root.querySelector(selector) as HTMLInputElement;
      expect(input.labels).toHaveLength(1);
      return input.labels![0]!.firstChild?.textContent;
    };
    expect(named('input[type=email]')).toBe('Email');
    expect(named('input[type=password]')).toBe('Password');
    expect(root.querySelector('input[type=email]')!.getAttribute('autocomplete')).toBe('email');
    expect(root.querySelector('input[type=password]')!.getAttribute('autocomplete')).toBe('current-password');
  });

  it("shows what the client asks once Firebase brings the browser back signed in, and sends the user's allow", async () => {
    const auth = fakeAuth(ada());
    const service = fakeService();
    const { root, run, went, session } = setUp(auth, service, new Map([[CONSENT_STARTED_KEY, '1']]));
    await run;
    expect(auth.finish).toHaveBeenCalled();
    expect(session.has(CONSENT_STARTED_KEY)).toBe(false);
    expect(rememberedSignIn()).toBe(true);
    expect(service.calls).toEqual([{ path: OAUTH_ROUTES.request, body: REQUEST, authorization: 'Bearer ada-id-token' }]);
    expect(root.querySelector('h1')!.textContent).toBe('Claude wants to use your dagboard.ai account');
    expect(root.textContent).toContain('Signed in as ada@example.com.');
    expect([...root.querySelectorAll('li')].map((li) => li.textContent)).toEqual([OAUTH_SCOPE_TEXT['dagboards.read'], OAUTH_SCOPE_TEXT['bricks.read']]);
    expect(root.textContent).toContain('Then you go back to claude.ai.');
    button(root, 'Allow').click();
    await settle();
    expect(service.calls[1]).toEqual({ path: OAUTH_ROUTES.decision, body: { request: REQUEST, allow: true }, authorization: 'Bearer ada-id-token' });
    expect(went).toEqual([CODE_BACK]);
  });

  it("sends the user's denial, and goes where the service says", async () => {
    const denied = 'https://claude.ai/api/mcp/auth_callback?error=access_denied&state=st-1';
    const service = fakeService({ [OAUTH_ROUTES.decision]: [200, { redirect: denied }] });
    const { root, run, went } = setUp(fakeAuth(ada()), service);
    await run;
    button(root, 'Deny').click();
    await settle();
    expect(service.calls[1]!.body).toEqual({ request: REQUEST, allow: false });
    expect(went).toEqual([denied]);
  });

  it('signs in with an email, then asks', async () => {
    const auth = fakeAuth();
    const { root, run } = setUp(auth);
    await run;
    (root.querySelector('input[type=email]') as HTMLInputElement).value = ' ada@example.com ';
    (root.querySelector('input[type=password]') as HTMLInputElement).value = 'secret';
    root.querySelector('form')!.requestSubmit();
    await settle();
    await settle();
    expect(auth.signInWithEmail).toHaveBeenCalledWith('ada@example.com', 'secret');
    expect(button(root, 'Allow')).toBeTruthy();
  });

  it('writes the client’s name as text', async () => {
    const service = fakeService({ [OAUTH_ROUTES.request]: [200, { ...ASKED, client: { name: '<img src=x onerror=alert(1)>' } }] });
    const { root, run } = setUp(fakeAuth(ada()), service);
    await run;
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('h1')!.textContent).toBe('<img src=x onerror=alert(1)> wants to use your dagboard.ai account');
  });

  it('never asks with an unverified email: it signs out and says so', async () => {
    const auth = fakeAuth(ada(false));
    const service = fakeService();
    const { root, run } = setUp(auth, service);
    await run;
    expect(auth.signOut).toHaveBeenCalled();
    expect(service.calls).toEqual([]);
    expect(alert(root)).toBe('Verify ada@example.com first: open the link sent to it, then sign in again.');
  });

  it('switches account, and says when a sign-in failed or didn’t finish', async () => {
    const auth = fakeAuth(ada());
    const { root, run } = setUp(auth);
    await run;
    button(root, 'Use another account').click();
    await settle();
    expect(auth.signOut).toHaveBeenCalled();
    expect(button(root, 'Continue with Google')).toBeTruthy();

    const failing = fakeAuth();
    failing.finish.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'auth/account-exists-with-different-credential' }));
    const failed = setUp(failing);
    await failed.run;
    expect(alert(failed.root)).toBe('That email signs in another way: use the way you signed up with.');

    // A code the shared map doesn't name gets its generic message, as in Settings
    const unknown = fakeAuth();
    unknown.finish.mockRejectedValueOnce(Object.assign(new Error('Firebase: Error (auth/internal-error).'), { code: 'auth/internal-error' }));
    const broken = setUp(unknown);
    await broken.run;
    expect(alert(broken.root)).toBe('Sign-in didn’t work. Try again.');

    const unfinished = setUp(fakeAuth(), fakeService(), new Map([[CONSENT_STARTED_KEY, '1']]));
    await unfinished.run;
    expect(alert(unfinished.root)).toBe('Sign-in didn’t finish. Try again.');
  });

  it('says why the service refused, with the way back to the client it gave, and goes nowhere by itself', async () => {
    const back = 'https://claude.ai/api/mcp/auth_callback?error=invalid_request&state=st-1';
    const refused = setUp(fakeAuth(ada()), fakeService({ [OAUTH_ROUTES.request]: [400, { error: 'PKCE is required', redirect: back }] }));
    await refused.run;
    expect(refused.root.querySelector('#status')!.textContent).toBe('PKCE is required');
    expect(refused.root.querySelector('a')!.getAttribute('href')).toBe(back);
    expect(refused.went).toEqual([]);

    const unregistered = setUp(fakeAuth(ada()), fakeService({ [OAUTH_ROUTES.request]: [400, { error: "The app's redirect URI isn't one it registered", redirect: 'javascript:alert(1)' }] }));
    await unregistered.run;
    expect(unregistered.root.querySelector('a')).toBeNull();

    const down = setUp(fakeAuth(ada()), fakeService({ [OAUTH_ROUTES.request]: [503, { error: 'internal detail' }] }));
    await down.run;
    expect(down.root.querySelector('#status')!.textContent).toBe('dagboard.ai’s account service isn’t answering. Try again in a few minutes.');
  });

  it('signs out to sign in again when the service refuses the token', async () => {
    const auth = fakeAuth(ada());
    const { root, run } = setUp(auth, fakeService({ [OAUTH_ROUTES.request]: [401, { error: 'expired' }] }));
    await run;
    expect(auth.signOut).toHaveBeenCalled();
    expect(alert(root)).toBe('Sign in again.');
  });

  it('offers the sign-in again, saying why, when Firebase refuses the token because the sign-in ended', async () => {
    const ended = (code: string): Session => ({
      ...ada(),
      idToken: async () => {
        throw Object.assign(new Error(`Firebase: Error (${code}).`), { code });
      },
    });
    rememberSignIn(true);
    const auth = fakeAuth(ended('auth/user-token-expired'));
    const service = fakeService();
    const { root, run } = setUp(auth, service);
    await run;
    expect(service.calls).toEqual([]);
    expect(auth.signOut).toHaveBeenCalled();
    expect(rememberedSignIn()).toBe(false);
    expect(alert(root)).toBe('Your sign-in has ended. Sign in again.');
    expect(button(root, 'Continue with Google')).toBeTruthy();

    const disabled = setUp(fakeAuth(ended('auth/user-disabled')));
    await disabled.run;
    expect(alert(disabled.root)).toBe('This account is turned off. Contact support.');

    // Once the user was asked, the decision's token too
    let calls = 0;
    const later: Session = { ...ada(), idToken: async () => (calls++ === 0 ? 'ada-id-token' : ended('auth/user-token-expired').idToken()) };
    const deciding = setUp(fakeAuth(later));
    await deciding.run;
    button(deciding.root, 'Allow').click();
    await settle();
    expect(alert(deciding.root)).toBe('Your sign-in has ended. Sign in again.');
    expect(deciding.went).toEqual([]);
  });

  it("says the service isn't answering when the token fails for another reason", async () => {
    const offline: Session = {
      ...ada(),
      idToken: async () => {
        throw Object.assign(new Error('Firebase: Error (auth/network-request-failed).'), { code: 'auth/network-request-failed' });
      },
    };
    const auth = fakeAuth(offline);
    const { root, run } = setUp(auth);
    await run;
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(root.querySelector('#status')!.textContent).toBe('dagboard.ai’s account service isn’t answering. Try again in a few minutes.');
  });

  it('goes only to an http or https URL the service answered', async () => {
    const { root, run, went } = setUp(fakeAuth(ada()), fakeService({ [OAUTH_ROUTES.decision]: [200, { redirect: 'javascript:alert(1)' }] }));
    await run;
    button(root, 'Allow').click();
    await settle();
    expect(went).toEqual([]);
  });

  it('says when the build offers no sign-in', async () => {
    const { root, run } = setUp(null);
    await run;
    expect(root.textContent).toBe('This build of dagboard.ai offers no sign-in.');
  });

  it('gives the focus back to the control used once the form is drawn again, and moves none at first', async () => {
    const auth = fakeAuth();
    auth.signInWithEmail.mockRejectedValueOnce(Object.assign(new Error('wrong'), { code: 'auth/invalid-credential' }));
    const { root, run } = setUp(auth);
    await run;
    expect(document.activeElement).toBe(document.body);

    const password = root.querySelector('input[type=password]') as HTMLInputElement;
    const email = root.querySelector('input[type=email]') as HTMLInputElement;
    email.value = 'ada@example.com';
    email.dispatchEvent(new Event('input'));
    password.value = 'wrong';
    password.focus();
    root.querySelector('form')!.requestSubmit();
    await settle();
    expect(alert(root)).toBeTruthy();
    expect(document.activeElement).not.toBe(password);
    expect(document.activeElement).toBe(root.querySelector('input[type=password]'));

    const forgot = button(root, 'Forgot password?');
    forgot.focus();
    forgot.click();
    await settle();
    expect(root.querySelector('[role=status]')).toBeTruthy();
    expect(document.activeElement).not.toBe(forgot);
    expect(document.activeElement).toBe(button(root, 'Forgot password?'));
  });

  it('"Forgot password?" sends the reset email for the email typed, keeps the email, and says the same for any', async () => {
    const auth = fakeAuth();
    auth.sendPasswordReset.mockRejectedValueOnce(Object.assign(new Error('no user'), { code: 'auth/user-not-found' }));
    const { root, run } = setUp(auth);
    await run;
    const email = root.querySelector('input[type=email]') as HTMLInputElement;
    email.value = ' nobody@example.com ';
    email.dispatchEvent(new Event('input'));
    button(root, 'Forgot password?').click();
    await settle();
    expect(auth.sendPasswordReset).toHaveBeenCalledWith('nobody@example.com');
    expect(root.querySelector('[role=status]')!.textContent).toBe('If an account exists for that email, a reset link is on its way.');
    expect(alert(root)).toBeUndefined();
    expect((root.querySelector('input[type=email]') as HTMLInputElement).value).toBe('nobody@example.com');
  });

  it('"Forgot password?" asks for the email when none is typed, and says why a reset failed', async () => {
    const auth = fakeAuth();
    const { root, run } = setUp(auth);
    await run;
    button(root, 'Forgot password?').click();
    expect(alert(root)).toBe('Type your email, then choose “Forgot password?” again.');
    expect(auth.sendPasswordReset).not.toHaveBeenCalled();

    auth.sendPasswordReset.mockRejectedValueOnce(Object.assign(new Error('slow down'), { code: 'auth/too-many-requests' }));
    (root.querySelector('input[type=email]') as HTMLInputElement).value = 'ada@example.com';
    button(root, 'Forgot password?').click();
    await settle();
    expect(alert(root)).toBe('Too many attempts. Wait a moment, then try again.');
    expect(root.querySelector('[role=status]')).toBeNull();
  });
});
