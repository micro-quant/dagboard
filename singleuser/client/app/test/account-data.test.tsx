// @vitest-environment jsdom
// Settings → Account's data, on the app's harness, with a build that offers
// sign-in, and fakes of Firebase Auth and of the account service, so nothing calls either:
// - Export saves what the service answers as a JSON file, and asks nothing until it's pressed;
// - Delete account says what it ends and deletes, and what it keeps and doesn't touch, asks for the
//   email, deletes on the service, then the sign-in in Firebase, and signs out;
// - with a subscription in use, it says the subscription ends at once with no refund, and opens the
//   billing portal before confirming; it says so of any subscription while the plan isn't known;
// - a stale sign-in signs out to sign in again, and the service's refusal shows;
// - a sign-in that Firebase won't delete is signed out, with the data deleted.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blurWhenDisabled, click, closeApp, eventually, find, openApp, openSettingsFromSidebar, press, typeInto } from './app.tsx';
import type { AccountAuth, Session } from '../src/account/types.ts';

const ACCOUNT = vi.hoisted(() => ({ apiKey: 'AIzaSyA-fake-key-0123456789', projectId: 'dagboard-test', service: 'https://api.dagboard.ai' }));

vi.mock('../src/account/config.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), ACCOUNT }));

// A build with the paid side's billing calls, which the free build leaves out
vi.mock('../src/paid.ts', async (importOriginal) => {
  const { PAID } = await importOriginal<typeof import('../src/paid.ts')>();
  const { FAKE_BILLING } = await import('./fake-billing.ts');
  return { PAID: { ...PAID, billing: FAKE_BILLING } };
});

const fake = vi.hoisted(() => ({ current: undefined as string | undefined, deleted: [] as string[], refuseDelete: false }));

vi.mock('../src/account/firebase.ts', () => {
  const session = (email: string): Session => ({ email, verified: true, idToken: async () => `token-for-${email}` });
  const auth: AccountAuth = {
    current: async () => (fake.current === undefined ? null : session(fake.current)),
    signInWithEmail: async (email) => ((fake.current = email), session(email)),
    createAccount: async (email) => ((fake.current = email), session(email)),
    sendVerification: async () => undefined,
    sendPasswordReset: async () => undefined,
    signOut: async () => {
      fake.current = undefined;
    },
    deleteAccount: async () => {
      if (fake.refuseDelete) throw Object.assign(new Error('nope'), { code: 'auth/requires-recent-login' });
      fake.deleted.push(fake.current!);
      fake.current = undefined;
    },
  };
  return { accountAuth: () => auth };
});

const { SIGNED_IN_KEY } = await import('../src/account/config.ts');
const { files } = await import('../src/account/data.ts');
const { stripeNavigation } = await import('../src/account/subscribe.ts');

const EXPORT = { export: 'dagboard.ai account', version: 1, account: { email: 'ada@example.com' }, plan: null };
const DELETED = { stripe: { subscriptions: ['sub_1'], expired_sessions: 0, kept_customers: 1 }, deleted: ['subscriber', 'credits', 'ai_requests'], kept: ['legal_acceptances'] };
const PRO = { plan: 'pro', source: 'STRIPE', state: 'ACTIVE', periodEnd: '2026-11-23T12:00:00Z' };

/** The requests to the account service, by method and path, with their token and body. */
let requests: { method: string; path: string; authorization: string | null; body?: unknown }[];
let answers: Record<string, () => Response>;
let saved: { name: string; data: unknown }[];
let assign: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  fake.current = 'ada@example.com';
  fake.deleted = [];
  fake.refuseDelete = false;
  localStorage.setItem(SIGNED_IN_KEY, '1');
  requests = [];
  saved = [];
  vi.spyOn(files, 'save').mockImplementation((name, data) => void saved.push({ name, data }));
  assign = vi.spyOn(stripeNavigation, 'assign').mockImplementation(() => undefined);
  answers = {
    'GET /v1/me': () => Response.json({ subject: 'user:ada@example.com' }),
    'GET /v1/account/export': () => Response.json(EXPORT),
    'DELETE /v1/account': () => Response.json(DELETED),
  };
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith('http')) return real(input, init);
    const method = init?.method ?? 'GET';
    const { pathname } = new URL(url);
    requests.push({
      method,
      path: pathname,
      authorization: new Headers(init?.headers).get('Authorization'),
      ...(init?.body !== undefined && { body: JSON.parse(String(init.body)) as unknown }),
    });
    return (answers[`${method} ${pathname}`] ?? (() => Response.json({ error: 'Not found' }, { status: 404 })))();
  });
});

afterEach(() => {
  closeApp();
  vi.restoreAllMocks();
  localStorage.clear();
});

const section = () => find('[data-testid="settings-section"]');

async function openData() {
  await openApp('/~');
  await openSettingsFromSidebar('account');
  return find('[data-testid="account-data"]');
}

async function confirmDelete(email = 'ada@example.com') {
  await click(await find('[data-testid="account-delete"]'));
  await typeInto(await find<HTMLInputElement>('[data-testid="account-delete-email"]'), email);
  await click(await find('[data-testid="account-delete-now"]'));
}

describe('Settings → Account: your data', () => {
  it('asks the service nothing about the data until Export is pressed, then saves its answer as a file', async () => {
    await openData();
    // and the storage, and whether the managed AI is suspended
    await eventually(() => expect(requests.map((r) => `${r.method} ${r.path}`).sort()).toEqual(['GET /v1/ai/credits', 'GET /v1/me', 'GET /v1/storage/usage']));
    await click(await find('[data-testid="account-export"]'));
    await eventually(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.name).toMatch(/^dagboard-account-\d{4}-\d{2}-\d{2}\.json$/);
    expect(saved[0]!.data).toEqual(EXPORT);
    expect(requests.at(-1)).toEqual({ method: 'GET', path: '/v1/account/export', authorization: 'Bearer token-for-ada@example.com' });
  });

  it("shows the export's failure", async () => {
    answers['GET /v1/account/export'] = () => Response.json({ error: "Your account's records aren't answering" }, { status: 502 });
    await openData();
    await click(await find('[data-testid="account-export"]'));
    await eventually(async () => expect((await find('[data-testid="account-data-error"]')).textContent).toContain("aren't answering"));
    expect(saved).toEqual([]);
  });

  it('gives Export and Delete account back the focus that the browser took from them while they were busy', async () => {
    answers['GET /v1/account/export'] = () => Response.json({ error: "Your account's records aren't answering" }, { status: 502 });
    answers['DELETE /v1/account'] = () => Response.json({ error: "Your account's records aren't answering" }, { status: 502 });
    await openData();
    const blurred = blurWhenDisabled();

    const exportButton = await find('[data-testid="account-export"]');
    await press(exportButton);
    await find('[data-testid="account-data-error"]');
    expect(blurred()).toBe(1);
    await eventually(() => expect(document.activeElement).toBe(exportButton));

    await click(await find('[data-testid="account-delete"]'));
    await typeInto(await find<HTMLInputElement>('[data-testid="account-delete-email"]'), 'ada@example.com');
    const deleteButton = await find('[data-testid="account-delete-now"]');
    await press(deleteButton);
    await eventually(() => expect(blurred()).toBe(2));
    await find('[data-testid="account-data-error"]');
    await eventually(() => expect(document.activeElement).toBe(deleteButton));
  });

  it("says what deletion deletes, keeps and doesn't touch, and deletes only with the email typed", async () => {
    answers['GET /v1/billing/plan'] = () => Response.json({ plan: 'free', state: 'ACTIVE' });
    await openData();
    await click(await find('[data-testid="account-delete"]'));
    const confirm = await find('[data-testid="account-delete-confirm"]');
    await eventually(() => expect(requests.map((r) => r.path)).toContain('/v1/billing/plan'));
    expect(confirm.textContent).toContain('Unused AI credits are lost, including bought ones.');
    expect(confirm.textContent).toContain(
      'Deletes the plan, the AI credits and their use, the log of recent AI requests, any suspensions of the managed AI, the requests for an invite to Pro or Enterprise, and the files kept in the account from dagboard.ai’s servers, then the sign-in.',
    );
    const untouched = (await find('[data-testid="account-delete-untouched"]')).textContent;
    expect(untouched).toContain(
      'Kept, as the law requires: the record of the terms accepted, and when, and the customer record at Stripe, the payment provider, with its invoices and payments',
    );
    expect(untouched).toContain('unlinked from the account');
    expect(untouched).toContain('The workspace in this browser isn’t touched.');
    // With no subscription, nothing is said of one
    await eventually(() => expect(confirm.querySelector('[data-testid="account-delete-subscription"]')).toBeNull());
    await typeInto(await find<HTMLInputElement>('[data-testid="account-delete-email"]'), 'eve@example.com');
    expect((await find<HTMLButtonElement>('[data-testid="account-delete-now"]')).disabled).toBe(true);
    expect(requests.some((r) => r.method === 'DELETE')).toBe(false);
  });

  it('says a subscription in use ends at once with no refund, and opens the billing portal before confirming', async () => {
    answers['GET /v1/billing/plan'] = () => Response.json(PRO);
    answers['POST /v1/billing/portal'] = () => Response.json({ url: 'https://billing.stripe.com/p/session/bps_1' });
    await openData();
    await click(await find('[data-testid="account-delete"]'));
    await eventually(async () =>
      expect((await find('[data-testid="account-delete-subscription"]')).textContent).toContain('The Pro subscription ends at once, with no refund for the rest of its period.'),
    );
    await click(await find('[data-testid="account-delete-portal"]', 'Open billing portal'));
    await eventually(() => expect(assign).toHaveBeenCalledWith('https://billing.stripe.com/p/session/bps_1'));
    expect(requests.find((r) => r.path === '/v1/billing/portal')).toMatchObject({ method: 'POST', authorization: 'Bearer token-for-ada@example.com' });
    expect(requests.some((r) => r.method === 'DELETE')).toBe(false);
  });

  it("says what happens to a subscription while the plan isn't known, and none where the service has no billing", async () => {
    answers['GET /v1/billing/plan'] = () => Response.json({ error: "Billing isn't answering" }, { status: 502 });
    await openData();
    await click(await find('[data-testid="account-delete"]'));
    await eventually(() => expect(requests.map((r) => r.path)).toContain('/v1/billing/plan'));
    expect((await find('[data-testid="account-delete-subscription"]')).textContent).toContain(
      'A subscription ends at once, with no refund for the rest of its period.',
    );
    expect(document.querySelector('[data-testid="account-delete-portal"]')).toBeNull();

    // The default answers have no billing routes: the service's 404
    delete answers['GET /v1/billing/plan'];
    await click(await find('button', 'Cancel'));
    await click(await find('[data-testid="account-delete"]'));
    await eventually(() => expect(requests.filter((r) => r.path === '/v1/billing/plan')).toHaveLength(2));
    await eventually(() => expect(document.querySelector('[data-testid="account-delete-subscription"]')).toBeNull());
  });

  it('deletes the account on the service, then the sign-in, and signs out', async () => {
    await openData();
    await confirmDelete('Ada@Example.com');
    await eventually(async () => expect((await find('[data-testid="account-notice"]')).textContent).toContain('Account deleted.'));
    expect(requests.at(-1)).toEqual({ method: 'DELETE', path: '/v1/account', authorization: 'Bearer token-for-ada@example.com', body: { confirm: 'Ada@Example.com' } });
    expect(fake.deleted).toEqual(['ada@example.com']);
    expect(localStorage.getItem(SIGNED_IN_KEY)).toBeNull();
    expect((await section()).textContent).toContain('Sign in with Google');
  });

  it('says which records the service kept', async () => {
    answers['DELETE /v1/account'] = () => Response.json({ ...DELETED, deleted: ['subscriber', 'credits'], kept: ['legal_acceptances', 'ai_requests'] });
    await openData();
    await confirmDelete();
    await eventually(async () =>
      expect((await find('[data-testid="account-notice"]')).textContent).toContain(
        'Account deleted. Kept: the record of the terms accepted and the log of recent AI requests.',
      ),
    );
  });

  it('signs out to sign in again when the sign-in is too old to delete with', async () => {
    answers['DELETE /v1/account'] = () => Response.json({ error: 'Sign in again to delete your account', code: 'RECENT_SIGN_IN' }, { status: 401 });
    await openData();
    await confirmDelete();
    await eventually(async () => expect((await find('[data-testid="account-notice"]')).textContent).toContain('Sign in again, then delete the account'));
    expect(fake.deleted).toEqual([]);
    expect(fake.current).toBeUndefined();
  });

  it("shows the service's refusal, and keeps the account", async () => {
    answers['DELETE /v1/account'] = () =>
      Response.json({ error: 'The subscription is still in use: cancel it in the billing portal first' }, { status: 409 });
    await openData();
    await confirmDelete();
    await eventually(async () => expect((await find('[data-testid="account-data-error"]')).textContent).toContain('cancel it in the billing portal first'));
    expect(fake.deleted).toEqual([]);
    expect(fake.current).toBe('ada@example.com');
  });

  it("signs out, with the data deleted, when Firebase won't delete the sign-in", async () => {
    fake.refuseDelete = true;
    await openData();
    await confirmDelete();
    await eventually(async () => expect((await find('[data-testid="account-notice"]')).textContent).toContain('data deleted, but not the sign-in'));
    expect(fake.current).toBeUndefined();
  });
});
