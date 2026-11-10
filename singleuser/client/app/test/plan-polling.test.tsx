// @vitest-environment jsdom
// The plan panel's reads of the plan, on fake timers, with a fake of the account service's plan
// route: one read as it opens; back from a plan's checkout, a read every two seconds until the
// plan bought shows, or for thirty seconds at most; a failed read, which stops the reads; a pack's
// return, which forgets its checkout only without a plan in use; and the unmount, which stops them.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountConfig } from '../src/account/config.ts';
import type { CheckoutUnderWay } from '../src/account/subscribe.ts';
import type { Session } from '../src/account/types.ts';
import type { BillingPlan } from '../src/paid-slots.ts';
import { FakeBillingError } from './fake-billing.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What the fake plan route answers next: a plan, or a failure it rejects with. */
const route = vi.hoisted(() => ({ answer: undefined as unknown, asked: 0 }));

// A build with the paid side's billing calls, which the free build leaves out
vi.mock('../src/paid.ts', async (importOriginal) => {
  const { PAID } = await importOriginal<typeof import('../src/paid.ts')>();
  const { FAKE_BILLING } = await import('./fake-billing.ts');
  return { PAID: { ...PAID, billing: FAKE_BILLING } };
});

vi.mock('../src/account/subscribe.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  billingFor: () => ({
    plan: async () => {
      route.asked += 1;
      if (route.answer instanceof Error) throw route.answer;
      return route.answer;
    },
  }),
}));

const { RETURN_POLL, usePlanPolling } = await import('../src/account/plan-polling.ts');
const { CHECKOUT_KEY, rememberCheckout } = await import('../src/account/subscribe.ts');

const FREE: BillingPlan = { plan: 'free', state: 'ACTIVE' };
const PLUS: BillingPlan = { plan: 'plus', source: 'STRIPE', state: 'ACTIVE' };
const CONFIG = { apiKey: 'AIzaSyA-fake-key-0123456789', projectId: 'dagboard-test', service: 'https://api.dagboard.ai' } as AccountConfig;
const SESSION: Session = { email: 'ada@example.com', verified: true, idToken: async () => 'token' };

let root: Root | undefined;
/** What the hook last returned. */
let seen: ReturnType<typeof usePlanPolling>;

function Probe({ returning }: { returning?: CheckoutUnderWay }) {
  seen = usePlanPolling(CONFIG, SESSION, returning);
  return null;
}

/** Mounts the hook, back from `returning` if given, and lets its first read answer. */
async function mount(returning?: CheckoutUnderWay) {
  root = createRoot(document.createElement('div'));
  await act(async () => root!.render(<Probe returning={returning} />));
  await advance(0);
}

function unmount() {
  act(() => root?.unmount());
  root = undefined;
}

/** Moves the fake clock on by `ms`, letting each read answer on the way. */
async function advance(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  route.answer = FREE;
  route.asked = 0;
  sessionStorage.clear();
});

afterEach(() => {
  unmount();
  vi.useRealTimers();
});

describe('usePlanPolling', () => {
  it('reads the plan once as it opens, with no return to wait for', async () => {
    await mount();
    expect(seen).toMatchObject({ plan: FREE, waiting: false, off: false, error: undefined });
    await advance(RETURN_POLL.forMs * 2);
    expect(route.asked).toBe(1);
  });

  it('back from a plan’s checkout, reads again every two seconds until the plan bought shows', async () => {
    expect(RETURN_POLL).toEqual({ everyMs: 2000, forMs: 30_000 });
    rememberCheckout();
    await mount({ kind: 'plan' });
    expect(seen).toMatchObject({ plan: FREE, waiting: true });
    await advance(RETURN_POLL.everyMs - 1);
    expect(route.asked).toBe(1);
    await advance(1);
    expect(route.asked).toBe(2);
    expect(seen.waiting).toBe(true);
    expect(sessionStorage.getItem(CHECKOUT_KEY)).not.toBeNull();

    route.answer = PLUS;
    await advance(RETURN_POLL.everyMs);
    expect(route.asked).toBe(3);
    expect(seen).toMatchObject({ plan: PLUS, waiting: false });
    expect(sessionStorage.getItem(CHECKOUT_KEY)).toBeNull();
    await advance(RETURN_POLL.forMs);
    expect(route.asked).toBe(3);
  });

  it('back from a plan’s checkout, stops after thirty seconds when the plan bought never shows', async () => {
    rememberCheckout();
    await mount({ kind: 'plan' });
    await advance(RETURN_POLL.forMs - 1);
    expect(seen.waiting).toBe(true);
    await advance(1);
    // A read at the start, and one every two seconds up to and including the thirtieth
    expect(route.asked).toBe(RETURN_POLL.forMs / RETURN_POLL.everyMs + 1);
    expect(seen).toMatchObject({ plan: FREE, waiting: false });
    expect(sessionStorage.getItem(CHECKOUT_KEY)).toBeNull();
    await advance(RETURN_POLL.forMs);
    expect(route.asked).toBe(RETURN_POLL.forMs / RETURN_POLL.everyMs + 1);
  });

  it('stops at a read that fails, with billing off or the error’s message', async () => {
    route.answer = new FakeBillingError(404, 'Not found');
    rememberCheckout();
    await mount({ kind: 'plan' });
    expect(seen).toMatchObject({ plan: undefined, waiting: false, off: true, error: undefined });
    expect(sessionStorage.getItem(CHECKOUT_KEY)).toBeNull();
    unmount();

    route.answer = new FakeBillingError(500, 'The account service is down');
    route.asked = 0;
    await mount({ kind: 'plan' });
    expect(seen).toMatchObject({ waiting: false, off: false, error: 'The account service is down' });
    await advance(RETURN_POLL.forMs);
    expect(route.asked).toBe(1);
  });

  it('clears the error the panel set at the next read that answers', async () => {
    rememberCheckout();
    await mount({ kind: 'plan' });
    act(() => seen.setError('The billing portal is down'));
    expect(seen.error).toBe('The billing portal is down');
    await advance(RETURN_POLL.everyMs);
    expect(seen.error).toBeUndefined();
  });

  it('back from a pack’s checkout, reads once, and forgets it only without a plan in use', async () => {
    rememberCheckout({ kind: 'pack', banked: 0 });
    route.answer = PLUS;
    await mount({ kind: 'pack', banked: 0 });
    expect(seen).toMatchObject({ plan: PLUS, waiting: false });
    expect(sessionStorage.getItem(CHECKOUT_KEY)).not.toBeNull();
    unmount();

    route.answer = FREE;
    await mount({ kind: 'pack', banked: 0 });
    expect(sessionStorage.getItem(CHECKOUT_KEY)).toBeNull();
    await advance(RETURN_POLL.forMs);
    expect(route.asked).toBe(2);
  });

  it('stops reading once the panel unmounts', async () => {
    rememberCheckout();
    await mount({ kind: 'plan' });
    unmount();
    await advance(RETURN_POLL.forMs);
    expect(route.asked).toBe(1);
    expect(sessionStorage.getItem(CHECKOUT_KEY)).not.toBeNull();
  });
});
