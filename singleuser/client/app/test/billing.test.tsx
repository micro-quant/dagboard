// @vitest-environment jsdom
// Subscribing, on the app's harness, with a build that offers sign-in, a legal list
// that has the cancellation and withdrawal document, and fakes of Firebase Auth and of the account
// service's billing routes, so nothing calls Firebase, the account service or Stripe:
// - the Pro & Enterprise page's Individual tier is open, and someone not signed in gets Sign in to
//   subscribe, which opens Settings → Account, with no Firebase loaded and no request;
// - Subscribe shows a card for each plan the prices route answers, in the buyer's currency, marked
//   "incl. VAT" or "+ tax" by the route's tax flag, with its storage and AI credits, and
//   before paying, links the terms, the privacy policy, and cancellation and withdrawal, then opens
//   Checkout for the signed-in subscriber, in that currency;
// - the return from Checkout shows the plan once the account service has it;
// - Settings → Account shows the plan, its state and its period, and Manage billing opens the portal;
// - the wallet: the monthly credits left and their reset, each pack's credits left and expiry, and
//   the order of use; beside a plan in use, the credit packs on sale, with their prices,
//   their expiry and the documents, and Buy opens Checkout; the return shows the credits once the
//   service added them;
// - while billing is off, the service answers 404 and no price or checkout shows;
// - without the withdrawal document, or sign-in, nothing is offered.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blurWhenDisabled, click, closeApp, eventually, find, openApp, openSettingsFromSidebar, press } from './app.tsx';
import type { AccountAuth, Session } from '../src/account/types.ts';
import type { LegalDocument } from '../src/legal.ts';

const ACCOUNT = vi.hoisted(() => ({ apiKey: 'AIzaSyA-fake-key-0123456789', projectId: 'dagboard-test', service: 'https://api.dagboard.ai' }));

vi.mock('../src/account/config.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), ACCOUNT }));

// The list once cancellation and withdrawal is published
vi.mock('../src/legal.ts', async (importOriginal) => {
  const real = await importOriginal<{ LEGAL: readonly LegalDocument[] }>();
  const withdrawal: LegalDocument = {
    path: 'withdrawal',
    title: 'Cancellation and Withdrawal',
    document: 'https://app.termly.io/document/withdrawal/00000000-0000-4000-8000-000000000000',
    version: 1,
    editions: ['su'],
  };
  return { ...real, LEGAL: [...real.LEGAL, withdrawal] };
});

const fake = vi.hoisted(() => ({ current: undefined as string | undefined, verified: true, started: 0, currency: 'eur' }));

// The buyer's currency, which the test picks, as their time zone would
vi.mock('../src/account/billing-text.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), buyerCurrency: () => fake.currency }));

// A build with the paid side's billing calls, which the free build leaves out
vi.mock('../src/paid.ts', async (importOriginal) => {
  const { PAID } = await importOriginal<typeof import('../src/paid.ts')>();
  const { FAKE_BILLING } = await import('./fake-billing.ts');
  return { PAID: { ...PAID, billing: FAKE_BILLING } };
});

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
const { BILLING, CHECKOUT_KEY, CHECKOUT_DOCUMENTS, checkoutDocuments, stripeNavigation } = await import('../src/account/subscribe.ts');
const { RETURN_POLL } = await import('../src/account/Billing.tsx');
const { LEGAL } = await import('../src/legal.ts');

const GiB = 2 ** 30;
/** A plan's price, as the prices route answers it in `currency`. */
const offer = (plan: string, amount: number, currency: string, taxInclusive: boolean, storageBytes: number, aiCreditsMonth: number) => ({
  price: `price_${plan}`, plan, amount, currency, taxInclusive, currencies: ['usd', 'eur', 'gbp'], interval: 'month', interval_count: 1, storageBytes,
  dagboards: null, aiCreditsMonth,
});
/** A pack's price, as the prices route answers it in `currency`. */
const pack = (credits: number, amount: number, currency: string, taxInclusive: boolean) => ({
  price: `price_pack_${credits}`, credits, expiryMonths: 12, amount, currency, taxInclusive, currencies: ['usd', 'eur', 'gbp'],
});
/** What the prices route answers in each currency: EUR's amounts include VAT, and USD's are before tax. */
const CATALOGUES: Record<string, { prices: object[]; packs: object[] }> = {
  eur: {
    prices: [offer('plus', 1300, 'eur', true, GiB, 1200), offer('max', 2600, 'eur', true, 10 * GiB, 2400)],
    packs: [pack(500, 700, 'eur', true), pack(2000, 2600, 'eur', true)],
  },
  usd: {
    prices: [offer('plus', 1000, 'usd', false, GiB, 1200), offer('max', 2000, 'usd', false, 10 * GiB, 2400)],
    packs: [pack(500, 500, 'usd', false), pack(2000, 2000, 'usd', false)],
  },
};
const FREE = { plan: 'free', state: 'ACTIVE' };
const PLUS = { plan: 'plus', source: 'STRIPE', state: 'ACTIVE', periodEnd: '2026-11-23T12:00:00Z' };
const MICRO = 1_000_000;
/** A pack's credits left, in the ledger's millionths, as the service lists it. */
const grant = (credits: number, purchased: string, expires: string) => ({ microcredits: credits * MICRO, purchased, expires });

/** The requests to the account service, by method and path, with their token and body. */
let requests: { method: string; path: string; authorization: string | null; body?: unknown }[];
/** The plan the fake account service answers, which the test changes. */
let plan: object;
/** Whether it answers the packs it sells: not as a service older than the packs. */
let answersPacks: boolean;
/** The plan's monthly credits, and what the period used of them. */
let allowance: number;
let used: number;
/** The packs' credits left, which a pack's webhook adds to. */
let grants: ReturnType<typeof grant>[];
/** Whether billing is off: nothing on sale, so its routes answer 404. */
let off: boolean;
let assign: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  fake.current = undefined;
  fake.verified = true;
  fake.started = 0;
  fake.currency = 'eur';
  requests = [];
  plan = FREE;
  answersPacks = true;
  allowance = 0;
  used = 0;
  grants = [];
  off = false;
  sessionStorage.clear();
  RETURN_POLL.everyMs = 20;
  assign = vi.spyOn(stripeNavigation, 'assign').mockImplementation(() => undefined);
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith('http')) return real(input, init);
    const { pathname, search } = new URL(url);
    requests.push({
      method: init?.method ?? 'GET',
      path: pathname + search,
      authorization: new Headers(init?.headers).get('Authorization'),
      ...(typeof init?.body === 'string' && { body: JSON.parse(init.body) as unknown }),
    });
    if (off && pathname.startsWith('/v1/billing/')) return Response.json({ error: 'Not found' }, { status: 404 });
    switch (pathname) {
      case '/v1/me':
        return Response.json({ subject: `user:${fake.current}` });
      case '/v1/billing/plan':
        return Response.json(plan);
      case '/v1/billing/prices': {
        const { prices, packs: sold } = CATALOGUES[new URL(url).searchParams.get('currency') ?? 'eur']!;
        return Response.json({ prices, ...(answersPacks && { packs: sold }) });
      }
      case '/v1/ai/credits': {
        const banked = grants.reduce((sum, one) => sum + one.microcredits, 0);
        const balance = Math.max(allowance - used, 0) * MICRO + banked;
        return Response.json({
          credits: {
            plan: 'plus', unlimited: false, allowanceMicrocredits: allowance * MICRO, usedMicrocredits: used * MICRO, topUpMicrocredits: banked, grants,
            balanceMicrocredits: balance, available: balance > 0, periodEnd: '2026-11-23T12:00:00Z',
          },
        });
      }
      case '/v1/billing/checkout':
        return Response.json({ url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
      case '/v1/billing/portal':
        return Response.json({ url: 'https://billing.stripe.com/p/session/bps_1' });
    }
    return Response.json({ error: 'Not found' }, { status: 404 });
  });
});

afterEach(() => {
  closeApp();
  vi.restoreAllMocks();
});

const signedIn = () => {
  fake.current = 'ada@example.com';
  localStorage.setItem(SIGNED_IN_KEY, '1');
};
const individual = () => find('[data-tier="individual"]');
/** Has the account service refuse the requests to `path` from now on. */
const refuse = (path: string) => {
  const answer = vi.mocked(globalThis.fetch).getMockImplementation()!;
  vi.mocked(globalThis.fetch).mockImplementation(async (input, init) =>
    new URL(input instanceof Request ? input.url : String(input), location.href).pathname === path
      ? Response.json({ error: "Billing isn't answering" }, { status: 502 })
      : answer(input, init),
  );
};
const button = async (within: Element, text: string) =>
  eventually(() => {
    const found = [...within.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(text));
    expect(found, text).toBeDefined();
    return found!;
  });

describe('checkoutDocuments', () => {
  it('needs the terms, the privacy policy, and cancellation and withdrawal, which the shipped list lacks yet', () => {
    expect(CHECKOUT_DOCUMENTS).toEqual(['terms', 'privacy', 'withdrawal']);
    expect(checkoutDocuments(LEGAL)?.map((doc) => doc.path)).toEqual(['terms', 'privacy', 'withdrawal']);
    expect(checkoutDocuments(LEGAL.filter((doc) => doc.path !== 'withdrawal'))).toBeNull();
    expect(BILLING?.documents.map((doc) => doc.title)).toEqual(['Terms of Service', 'Privacy Policy', 'Cancellation and Withdrawal']);
  });
});


describe('Subscribe on Pro & Enterprise', () => {
  const cards = (within: Element) =>
    [...within.querySelectorAll('[data-testid="billing-offer"]')].map((card) => [
      card.getAttribute('data-plan'),
      card.querySelector('[data-testid="billing-offer-price"]')?.textContent,
      [...card.querySelectorAll('li')].map((item) => item.textContent),
    ]);

  it('opens Individual, and asks someone not signed in to sign in, in Settings, with no Firebase and no request', async () => {
    await openApp('/pro');
    const tier = await individual();
    expect(tier.querySelector('.mantine-Badge-root')?.textContent).toBe('Open now');
    await click(await find('[data-testid="tier-sign-in"]', 'Sign in to subscribe'));
    await eventually(async () => expect((await find('[data-testid="settings-section"]')).textContent).toContain('Needed only to subscribe'));
    expect(fake.started).toBe(0);
    expect(requests).toEqual([]);
  });

  it("shows each plan's card from the prices route, in euros with VAT included, and Free's own key", async () => {
    signedIn();
    await openApp('/pro');
    const tier = await individual();
    await button(tier, 'Subscribe to Plus');
    expect(cards(tier)).toEqual([
      ['plus', '€13.00 a month incl. VAT', ['1 GB of account storage', '1,200 AI credits a month']],
      ['max', '€26.00 a month incl. VAT', ['10 GB of account storage', '2,400 AI credits a month']],
    ]);
    expect(tier.querySelector('[data-testid="billing-credits-unit"]')?.textContent).toBe(
      'The managed AI charges credits for what each question uses: 100 credits are £1 of AI.',
    );
    expect(tier.querySelector('[data-testid="billing-free-ai"]')?.textContent).toBe(
      'Your own AI key is free and unlimited. Managed AI needs a plan or a top-up.',
    );
    expect(requests.map((request) => request.path)).toContain('/v1/billing/prices?currency=eur');
  });

  it('shows them in dollars, before tax, where the buyer pays in dollars', async () => {
    signedIn();
    fake.currency = 'usd';
    await openApp('/pro');
    const tier = await individual();
    await button(tier, 'Subscribe to Plus');
    expect(cards(tier).map(([plan, price]) => [plan, price])).toEqual([
      ['plus', '$10.00 a month + tax'],
      ['max', '$20.00 a month + tax'],
    ]);
  });

  it('links the documents before paying, then opens Checkout for the signed-in subscriber, in the currency shown', async () => {
    signedIn();
    await openApp('/pro');
    const tier = await individual();
    const subscribe = await button(tier, 'Subscribe to Max');
    const links = [...tier.querySelectorAll<HTMLAnchorElement>('[data-testid="billing-documents"] a')];
    expect(links.map((link) => [link.textContent, link.getAttribute('href'), link.target])).toEqual([
      ['Terms of Service', '/legal/terms/', '_blank'],
      ['Privacy Policy', '/legal/privacy/', '_blank'],
      ['Cancellation and Withdrawal', '/legal/withdrawal/', '_blank'],
    ]);
    expect(tier.textContent).toContain('Plan: Free');
    await click(subscribe);
    await eventually(() => expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1'));
    expect(requests.find((request) => request.path === '/v1/billing/checkout')).toEqual({
      method: 'POST', path: '/v1/billing/checkout', authorization: 'Bearer token-for-ada@example.com', body: { price: 'price_max', currency: 'eur' },
    });
    expect(requests.every((request) => request.authorization === 'Bearer token-for-ada@example.com')).toBe(true);
    expect(JSON.parse(sessionStorage.getItem(CHECKOUT_KEY)!)).toEqual({ kind: 'plan' });
    expect(tier.querySelector('[data-testid="billing-packs"]')).toBeNull();
  });

  it('shows the plan on the return from Checkout, once the account service has it', async () => {
    signedIn();
    sessionStorage.setItem(CHECKOUT_KEY, JSON.stringify({ kind: 'plan' }));
    await openApp('/pro?checkout=done');
    const tier = await individual();
    await find('[data-testid="billing-waiting"]', 'Setting up the subscription…');
    await eventually(() => expect(requests.filter((request) => request.path === '/v1/billing/plan').length).toBeGreaterThan(1));
    plan = PLUS;
    await eventually(() => expect(tier.querySelector('[data-testid="billing-plan-name"]')?.textContent).toBe('Plan: Plus'));
    expect(tier.querySelector('[data-testid="billing-period"]')?.textContent).toBe('Renews on 23 November 2026');
    expect(tier.querySelector('[data-testid="billing-subscribe"]')).toBeNull();
    expect(tier.querySelector('[data-testid="billing-free-ai"]')).toBeNull();
    expect(sessionStorage.getItem(CHECKOUT_KEY)).toBeNull();
  });

  it('asks an unverified email to verify first, with no call to the account service', async () => {
    signedIn();
    fake.verified = false;
    await openApp('/pro');
    await find('[data-testid="tier-sign-in"]', 'Open your account');
    expect((await individual()).textContent).toContain('Verify ada@example.com to subscribe.');
    expect(requests).toEqual([]);
  });

  it('shows no price while billing is off', async () => {
    signedIn();
    off = true;
    await openApp('/pro');
    const tier = await individual();
    await eventually(() => expect(requests.map((request) => request.path)).toContain('/v1/billing/plan'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(tier.querySelector('[data-testid="billing-plan"]')).toBeNull();
    expect(tier.textContent).not.toMatch(/€|\$|Subscribe/);
    expect(requests.map((request) => request.path)).not.toContain('/v1/billing/prices?currency=eur');
  });
});

describe('the plan in Settings → Account', () => {
  it('shows the plan, its state and its period, and Manage billing opens the portal', async () => {
    signedIn();
    plan = { ...PLUS, endsAtPeriodEnd: true };
    await openApp('/');
    await openSettingsFromSidebar('account');
    const panel = await find('[data-testid="billing-plan"]');
    await eventually(() => expect(panel.querySelector('[data-testid="billing-plan-name"]')?.textContent).toBe('Plan: Plus'));
    expect(panel.textContent).toContain('Active');
    expect(panel.querySelector('[data-testid="billing-period"]')?.textContent).toBe('Ends on 23 November 2026');
    await click(await find('[data-testid="billing-portal"]', 'Manage billing'));
    await eventually(() => expect(assign).toHaveBeenCalledWith('https://billing.stripe.com/p/session/bps_1'));
    expect(requests.find((request) => request.path === '/v1/billing/portal')).toMatchObject({ method: 'POST', authorization: 'Bearer token-for-ada@example.com' });
  });

  it("offers an ended plan Subscribe again, and shows the account service's refusal of a checkout", async () => {
    signedIn();
    plan = { ...PLUS, state: 'CANCELLED' };
    await openApp('/');
    await openSettingsFromSidebar('account');
    const panel = await find('[data-testid="billing-plan"]');
    await eventually(() => expect(panel.textContent).toContain('Ended'));
    vi.mocked(globalThis.fetch).mockImplementationOnce(async () => Response.json({ error: 'This is bought already: change it in the billing portal' }, { status: 409 }));
    await click(await button(panel, 'Subscribe to Plus'));
    await eventually(() => expect(panel.querySelector('[data-testid="billing-error"]')?.textContent).toContain('This is bought already'));
    expect(assign).not.toHaveBeenCalled();
  });

  it('gives Manage billing and Subscribe back the focus that the browser took from them where they fail', async () => {
    signedIn();
    plan = { ...PLUS, state: 'CANCELLED' };
    await openApp('/');
    await openSettingsFromSidebar('account');
    const panel = await find('[data-testid="billing-plan"]');
    await eventually(() => expect(panel.textContent).toContain('Ended'));
    const blurred = blurWhenDisabled();

    const manage = await find('[data-testid="billing-portal"]', 'Manage billing');
    refuse('/v1/billing/portal');
    await press(manage);
    await eventually(() => expect(panel.querySelector('[data-testid="billing-error"]')).not.toBeNull());
    expect(blurred()).toBe(1);
    await eventually(() => expect(document.activeElement).toBe(manage));

    const subscribe = await button(panel, 'Subscribe to Plus');
    refuse('/v1/billing/checkout');
    await press(subscribe);
    await eventually(() => expect(panel.querySelector('[data-testid="billing-subscribe"] [data-testid="billing-error"]')).not.toBeNull());
    expect(blurred()).toBe(2);
    await eventually(() => expect(document.activeElement).toBe(subscribe));
    expect(assign).not.toHaveBeenCalled();
  });

  it('offers no checkout while billing is off', async () => {
    signedIn();
    off = true;
    await openApp('/');
    await openSettingsFromSidebar('account');
    await find('[data-testid="account-subject"]');
    await eventually(() => expect(requests.map((request) => request.path)).toContain('/v1/billing/plan'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.querySelector('[data-testid="billing-plan"]')).toBeNull();
    expect(document.querySelector('[data-testid="billing-error"]')).toBeNull();
    expect(requests.some((request) => request.path.startsWith('/v1/billing/prices'))).toBe(false);
  });
});

describe('the wallet and the credit packs', () => {
  const packs = (within: Element) =>
    [...within.querySelectorAll('[data-testid="billing-pack"]')].map((one) => [
      one.querySelector('button')?.textContent,
      one.querySelector('[data-testid="billing-pack-expiry"]')?.textContent,
    ]);
  const wallet = (within: Element) => [...within.querySelectorAll('[data-testid="billing-wallet"] p')].map((line) => line.textContent);
  const ORDER = 'The assistant uses the monthly credits first, then the packs’, soonest-expiring first.';

  it("shows the monthly credits left and their reset, each pack's credits and expiry, and the order of use", async () => {
    signedIn();
    plan = PLUS;
    allowance = 1200;
    used = 860;
    grants = [grant(120.5, '2026-01-10T09:00:00Z', '2027-01-10T09:00:00Z'), grant(500, '2026-10-01T09:00:00Z', '2027-10-01T09:00:00Z')];
    await openApp('/');
    await openSettingsFromSidebar('account');
    const panel = await find('[data-testid="billing-plan"]');
    await eventually(() =>
      expect(wallet(panel)).toEqual([
        'Monthly credits: 340 left, reset on 23 November 2026',
        'Pack: 121 left, expires on 10 January 2027',
        'Pack: 500 left, expires on 1 October 2027',
        ORDER,
      ]),
    );
  });

  it('lists the packs the service sells, with their prices and expiry, and the documents, and Buy opens Checkout', async () => {
    signedIn();
    plan = PLUS;
    allowance = 1200;
    grants = [grant(20, '2026-10-01T09:00:00Z', '2027-10-01T09:00:00Z')];
    await openApp('/');
    await openSettingsFromSidebar('account');
    const panel = await find('[data-testid="billing-plan"]');
    await eventually(() =>
      expect(packs(panel)).toEqual([
        ['Buy 500 credits, €7.00 incl. VAT', 'Expires 12 months after purchase'],
        ['Buy 2,000 credits, €26.00 incl. VAT', 'Expires 12 months after purchase'],
      ]),
    );
    const links = [...panel.querySelectorAll<HTMLAnchorElement>('[data-testid="billing-packs-documents"] a')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/legal/terms/', '/legal/privacy/', '/legal/withdrawal/']);

    await click(await button(panel, 'Buy 2,000 credits'));
    await eventually(() => expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1'));
    expect(requests.find((request) => request.path === '/v1/billing/checkout')).toEqual({
      method: 'POST', path: '/v1/billing/checkout', authorization: 'Bearer token-for-ada@example.com', body: { price: 'price_pack_2000', currency: 'eur' },
    });
    // The banked credits before it, which the return waits to rise above
    expect(JSON.parse(sessionStorage.getItem(CHECKOUT_KEY)!)).toEqual({ kind: 'pack', banked: 20 });
  });

  it("gives a pack's Buy back the focus that the browser took from it where the checkout fails", async () => {
    signedIn();
    plan = PLUS;
    allowance = 1200;
    await openApp('/');
    await openSettingsFromSidebar('account');
    const panel = await find('[data-testid="billing-plan"]');
    const buy = await button(panel, 'Buy 500 credits');
    const blurred = blurWhenDisabled();
    refuse('/v1/billing/checkout');
    await press(buy);
    await eventually(() => expect(panel.querySelector('[data-testid="billing-packs"] [data-testid="billing-error"]')).not.toBeNull());
    expect(blurred()).toBe(1);
    await eventually(() => expect(document.activeElement).toBe(buy));
    expect(assign).not.toHaveBeenCalled();
  });

  it('prices the packs in dollars, before tax, where the buyer pays in dollars', async () => {
    signedIn();
    fake.currency = 'usd';
    plan = PLUS;
    allowance = 1200;
    await openApp('/');
    await openSettingsFromSidebar('account');
    const panel = await find('[data-testid="billing-plan"]');
    await eventually(() => expect(packs(panel).map(([label]) => label)).toEqual(['Buy 500 credits, $5.00 + tax', 'Buy 2,000 credits, $20.00 + tax']));
  });

  it('shows the credits on the return from Checkout, once the webhook added them', async () => {
    signedIn();
    plan = PLUS;
    allowance = 1200;
    used = 1200;
    grants = [grant(20, '2026-10-01T09:00:00Z', '2027-10-01T09:00:00Z')];
    sessionStorage.setItem(CHECKOUT_KEY, JSON.stringify({ kind: 'pack', banked: 20 }));
    await openApp('/pro?checkout=done');
    const tier = await individual();
    await find('[data-testid="billing-packs-waiting"]', 'Adding your credits…');
    // The plan is there already, so the return doesn't wait for it
    expect(tier.querySelector('[data-testid="billing-plan-name"]')?.textContent).toBe('Plan: Plus');
    await eventually(() => expect(requests.filter((request) => request.path === '/v1/ai/credits').length).toBeGreaterThan(1));
    grants = [...grants, grant(2000, '2026-10-29T09:00:00Z', '2027-10-29T09:00:00Z')];
    await eventually(() => expect(wallet(tier)).toContain('Pack: 2,000 left, expires on 29 October 2027'));
    expect(wallet(tier)[0]).toBe('Monthly credits: 0 left, reset on 23 November 2026');
    expect(tier.querySelector('[data-testid="billing-packs-waiting"]')).toBeNull();
    expect(sessionStorage.getItem(CHECKOUT_KEY)).toBeNull();
  });

  it("sells no packs without a plan in use, but shows a pack's credits left, and sells none from a service that answers none", async () => {
    signedIn();
    await openApp('/pro');
    const tier = await individual();
    await button(tier, 'Subscribe to Plus');
    await eventually(() => expect(requests.map((request) => request.path)).toContain('/v1/ai/credits'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    // No credits: no wallet
    expect(tier.querySelector('[data-testid="billing-packs"]')).toBeNull();
    closeApp();

    // A plan that ended leaves its packs' credits
    requests = [];
    plan = { ...PLUS, state: 'CANCELLED' };
    grants = [grant(300, '2026-10-01T09:00:00Z', '2027-10-01T09:00:00Z')];
    await openApp('/pro');
    const ended = await individual();
    await eventually(() => expect(wallet(ended)).toEqual(['Pack: 300 left, expires on 1 October 2027', ORDER]));
    expect(packs(ended)).toEqual([]);
    closeApp();

    requests = [];
    plan = PLUS;
    answersPacks = false;
    grants = [];
    await openApp('/pro');
    const again = await individual();
    await eventually(() => expect(again.querySelector('[data-testid="billing-plan-name"]')?.textContent).toBe('Plan: Plus'));
    await eventually(() => expect(requests.filter((request) => ['/v1/ai/credits', '/v1/billing/prices?currency=eur'].includes(request.path))).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(again.querySelector('[data-testid="billing-packs"]')).toBeNull();
  });
});
