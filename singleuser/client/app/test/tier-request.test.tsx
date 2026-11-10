// @vitest-environment jsdom
// Request an invite on Pro & Enterprise, on the app's harness, with a build
// that offers sign-in, and fakes of Firebase Auth and of the account service's /v1/interest, so
// nothing calls Firebase or the account service:
// - someone not signed in gets Sign in to request an invite on Pro and Enterprise, which opens
//   Settings → Account, with no Firebase loaded and no request;
// - an unverified user is asked to verify their email first;
// - a verified user sends the form, which says why it refuses one, and the tier then says when it
//   was requested and where the invite goes; Change your request sends it again;
// - the state staff give it shows, and a refusal or a failed connection says so, with the focus
//   back on Send request;
// - the form's problems are in the chosen language, and the day requested is in the user's time zone.
import { chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blurWhenDisabled, click, closeApp, eventually, find, openApp, press } from './app.tsx';
import type { AccountAuth, Session } from '../src/account/types.ts';

const ACCOUNT = vi.hoisted(() => ({ apiKey: 'AIzaSyA-fake-key-0123456789', projectId: 'dagboard-test', service: 'https://api.dagboard.ai' }));

vi.mock('../src/account/config.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), ACCOUNT }));

// The paid side's contract of invite requests, which the free build leaves out
vi.mock('../src/paid.ts', async (importOriginal) => {
  const { PAID } = await importOriginal<typeof import('../src/paid.ts')>();
  const { FAKE_INTEREST } = await import('./fake-interest.ts');
  return { PAID: { ...PAID, interest: FAKE_INTEREST } };
});

const fake = vi.hoisted(() => ({ current: undefined as string | undefined, verified: true, started: 0 }));

vi.mock('../src/account/firebase.ts', () => {
  const session = (email: string): Session => ({ email, verified: fake.verified, idToken: async () => `token-for-${email}` });
  const auth: AccountAuth = {
    current: async () => (fake.current === undefined ? null : session(fake.current)),
    signInWithEmail: async (email) => ((fake.current = email), session(email)),
    createAccount: async (email) => ((fake.current = email), session(email)),
    sendVerification: async () => undefined,
    sendPasswordReset: async () => undefined,
    signOut: async () => {
      fake.current = undefined;
    },
    deleteAccount: async () => undefined,
  };
  return { accountAuth: () => ((fake.started += 1), auth) };
});

const { SIGNED_IN_KEY } = await import('../src/account/config.ts');
const { formProblem, requestedText } = await import('../src/account/TierRequest.tsx');
const { startLocale } = await import('../src/locale.ts');

const AT = '2026-10-26T07:00:00.000Z';
const LIMITS = { maxCompany: 200, maxUseCase: 1000 };

/** The requests to the account service, by method and path, with their token and body. */
let requests: { method: string; path: string; authorization: string | null; body?: unknown }[];
/** The requests the fake service keeps, by tier. */
let kept: Record<string, object>;
/** What the fake service answers a POST instead, when set: a refusal, or a failed connection. */
let refuse: { status: number; error: string } | 'offline' | undefined;

beforeEach(() => {
  fake.current = undefined;
  fake.verified = true;
  fake.started = 0;
  requests = [];
  kept = {};
  refuse = undefined;
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith('http')) return real(input, init);
    const { pathname } = new URL(url);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    requests.push({ method, path: pathname, authorization: new Headers(init?.headers).get('Authorization'), ...(body !== undefined && { body }) });
    if (pathname === '/v1/interest' && method === 'GET') return Response.json({ requests: Object.values(kept) });
    if (pathname === '/v1/interest' && method === 'POST') {
      if (refuse === 'offline') throw new TypeError('Failed to fetch');
      if (refuse !== undefined) return Response.json({ error: refuse.error }, { status: refuse.status });
      const asked = { ...body! };
      delete asked.contact;
      const before = kept[asked.tier as string] as { state?: string } | undefined;
      kept[asked.tier as string] = { ...asked, email: fake.current, state: before?.state ?? 'new', requested: AT, updated: AT };
      return Response.json(kept[asked.tier as string]);
    }
    return Response.json({ error: 'Not found' }, { status: 404 });
  });
});

afterEach(async () => {
  closeApp();
  await chooseLocale(ENGLISH);
  vi.restoreAllMocks();
});

const signedIn = () => {
  fake.current = 'ada@example.com';
  localStorage.setItem(SIGNED_IN_KEY, '1');
};
const tier = (id: string) => find(`[data-tier="${id}"]`);
const form = () => find('[data-testid="tier-request-form"]');
const field = (within: Element, label: string) =>
  [...within.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select')].find(
    (input) => within.querySelector(`label[for="${input.id}"]`)?.textContent?.replace('*', '').trim() === label,
  )!;
const button = async (within: Element, text: string) =>
  eventually(() => {
    const found = [...within.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
    expect(found, text).toBeDefined();
    return found!;
  });

/** Sets a React-controlled field's value as typing or picking does. */
async function fill(input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input) as object, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

describe('Request an invite on Pro & Enterprise', () => {
  it('asks someone not signed in to sign in, in Settings, with no Firebase and no request', async () => {
    await openApp('/pro');
    const pro = await tier('pro');
    expect(pro.querySelector('.mantine-Badge-root')?.textContent).toBe('By invitation');
    expect((await tier('enterprise')).querySelector('[data-testid="tier-request-sign-in"]')?.textContent).toBe('Sign in to request an invite');
    // Individual, with no subscribing in this build, is coming soon, with no button
    expect((await tier('individual')).querySelector('button')).toBeNull();
    await click(await find('[data-tier="pro"] [data-testid="tier-request-sign-in"]', 'Sign in to request an invite'));
    await eventually(async () => expect((await find('[data-testid="settings-section"]')).textContent).toContain('Needed only to subscribe'));
    expect(fake.started).toBe(0);
    expect(requests).toEqual([]);
  });

  it('asks an unverified user to verify their email first', async () => {
    signedIn();
    fake.verified = false;
    await openApp('/pro');
    const pro = await tier('pro');
    await eventually(() => expect(pro.textContent).toContain('Verify ada@example.com to request an invite.'));
    expect(pro.querySelector('[data-testid="tier-request-sign-in"]')?.textContent).toBe('Open your account');
    expect(requests).toEqual([]);
  });

  it("sends a verified user's request, says why the form refuses one, and shows when it was requested", async () => {
    signedIn();
    await openApp('/pro');
    const pro = await tier('pro');
    await click(await button(pro, 'Request an invite'));
    const sheet = await form();
    expect(document.querySelector('.mantine-Modal-title')?.textContent).toBe('Request an invite to Pro');
    // The user's own organisation, which the browser can fill in
    expect(field(sheet, 'Company or team').getAttribute('autocomplete')).toBe('organization');

    // no company yet, then no consent
    await click(await button(sheet, 'Send request'));
    await eventually(() => expect(sheet.querySelector('[role="alert"]')?.textContent).toBe('Name the company or team, in at most 200 characters'));
    await fill(field(sheet, 'Company or team'), '  Acme Analytics ');
    await click(await button(sheet, 'Send request'));
    await eventually(() => expect(sheet.querySelector('[role="alert"]')?.textContent).toBe('Agree to be contacted about your invite'));
    expect(requests.filter(({ method }) => method === 'POST')).toEqual([]);

    await fill(field(sheet, 'How many people would use it'), '51-250');
    await fill(field(sheet, 'Where it would run'), 'gcp');
    await fill(field(sheet, 'What you’d build'), 'Risk dashboards for the desk');
    await click(sheet.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
    await click(await button(sheet, 'Send request'));

    await eventually(() => expect(pro.querySelector('[data-testid="tier-requested"]')?.textContent).toBe('Requested on 26 October 2026. We’ll email ada@example.com when your invite is ready.'));
    expect(requests.filter(({ method }) => method === 'POST')).toEqual([
      {
        method: 'POST',
        path: '/v1/interest',
        authorization: 'Bearer token-for-ada@example.com',
        body: { tier: 'pro', company: 'Acme Analytics', size: '51-250', hosting: 'gcp', useCase: 'Risk dashboards for the desk', contact: true },
      },
    ]);
    // Enterprise's own request is still to make
    expect((await button(await tier('enterprise'), 'Request an invite')).textContent).toBe('Request an invite');

    // Change your request starts from the one sent
    await click(await button(pro, 'Change your request'));
    const again = await form();
    expect([field(again, 'Company or team').value, field(again, 'How many people would use it').value, field(again, 'Where it would run').value]).toEqual(['Acme Analytics', '51-250', 'gcp']);
    expect(again.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true);
    await fill(field(again, 'How many people would use it'), '251+');
    await click(await button(again, 'Update request'));
    await eventually(() => expect((kept.pro as { size: string }).size).toBe('251+'));
  });

  it('shows the state staff gave a request', async () => {
    signedIn();
    kept = {
      pro: { tier: 'pro', company: 'Acme', size: '11-50', hosting: 'hosted', email: 'ada@example.com', state: 'invited', requested: AT, updated: AT },
      enterprise: { tier: 'enterprise', company: 'Acme', size: '251+', hosting: 'on_premise', email: 'ada@example.com', state: 'declined', requested: AT, updated: AT },
    };
    await openApp('/pro');
    await eventually(async () => expect((await tier('pro')).querySelector('[data-testid="tier-requested"]')?.textContent).toBe('Your invite went to ada@example.com.'));
    expect((await tier('enterprise')).querySelector('[data-testid="tier-requested"]')?.textContent).toBe('Requested on 26 October 2026. We’ll be in touch at ada@example.com.');
  });

  it("says why the service refused a request, or that it couldn't be reached", async () => {
    signedIn();
    await openApp('/pro');
    const pro = await tier('pro');
    await click(await button(pro, 'Request an invite'));
    const sheet = await form();
    await fill(field(sheet, 'Company or team'), 'Acme');
    await click(sheet.querySelector<HTMLInputElement>('input[type="checkbox"]')!);

    refuse = { status: 503, error: 'Too many writes to the same record at once: try again' };
    await click(await button(sheet, 'Send request'));
    await eventually(() => expect(sheet.querySelector('[role="alert"]')?.textContent).toBe('Too many writes to the same record at once: try again'));
    refuse = 'offline';
    await click(await button(sheet, 'Send request'));
    await eventually(() => expect(sheet.querySelector('[role="alert"]')?.textContent).toBe('Our servers couldn’t be reached: check your connection and try again.'));
    expect(pro.querySelector('[data-testid="tier-requested"]')).toBeNull();
  });

  it('gives Send request back the focus that the browser took from it where the request fails', async () => {
    signedIn();
    await openApp('/pro');
    const pro = await tier('pro');
    await click(await button(pro, 'Request an invite'));
    const sheet = await form();
    await fill(field(sheet, 'Company or team'), 'Acme');
    await click(sheet.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
    const blurred = blurWhenDisabled();

    refuse = 'offline';
    const send = await button(sheet, 'Send request');
    await press(send);
    await eventually(() => expect(sheet.querySelector('[role="alert"]')?.textContent).toBe('Our servers couldn’t be reached: check your connection and try again.'));
    expect(blurred()).toBe(1);
    await eventually(() => expect(document.activeElement).toBe(send));
  });
});

describe("The request form's problems and day", () => {
  it("says the form's problems in the chosen language", async () => {
    startLocale();
    await chooseLocale({ language: 'de', formats: null, timeZone: null });
    expect(formProblem({ company: '   ', useCase: '', contact: true }, LIMITS)).toBe('Nennen Sie das Unternehmen oder Team, mit höchstens 200 Zeichen');
    expect(formProblem({ company: 'x'.repeat(201), useCase: '', contact: true }, LIMITS)).toBe('Nennen Sie das Unternehmen oder Team, mit höchstens 200 Zeichen');
    expect(formProblem({ company: 'Acme', useCase: '', contact: false }, LIMITS)).toBe('Stimmen Sie zu, dass wir Sie zu Ihrer Einladung kontaktieren dürfen');
    expect(formProblem({ company: 'Acme', useCase: 'x'.repeat(1001), contact: true }, LIMITS)).toBe('„Was Sie bauen würden“ hat höchstens 1.000 Zeichen');
    expect(formProblem({ company: ' Acme ', useCase: '', contact: true }, LIMITS)).toBeUndefined();
  });

  it('shows the day requested in the user’s time zone, not UTC’s', async () => {
    const request = { tier: 'pro', company: 'Acme', size: '1-10', hosting: 'hosted', email: 'ada@example.com', state: 'new', updated: AT } as const;
    // 21:00 in New York on 1 November is 2 November in UTC
    await chooseLocale({ language: 'en', formats: null, timeZone: 'America/New_York' });
    expect(requestedText({ ...request, requested: '2026-11-02T02:00:00.000Z' })).toBe('Requested on 1 November 2026. We’ll email ada@example.com when your invite is ready.');
    // 05:00 in Tokyo on 1 November is still 31 October in UTC
    await chooseLocale({ language: 'en', formats: null, timeZone: 'Asia/Tokyo' });
    expect(requestedText({ ...request, state: 'declined', requested: '2026-10-31T20:00:00.000Z' })).toBe('Requested on 1 November 2026. We’ll be in touch at ada@example.com.');
  });
});
