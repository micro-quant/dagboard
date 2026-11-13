// What the account pages show of a subscriber's plan.
import { describe, expect, it } from 'vitest';
import { planName, planStatus } from '../src/account/billing-text.ts';

describe('planStatus', () => {
  it('shows a Stripe plan in use, with when it renews or ends', () => {
    expect(planStatus({ plan: 'pro', source: 'STRIPE', state: 'ACTIVE', periodEnd: '2026-11-23T12:00:00Z' })).toEqual({
      name: 'Pro', state: 'Active', period: 'Renews on 23 November 2026', stripe: true, subscribe: false,
    });
    expect(planStatus({ plan: 'pro', source: 'STRIPE', state: 'ACTIVE', periodEnd: '2026-11-23T12:00:00Z', endsAtPeriodEnd: true }).period).toBe('Ends on 23 November 2026');
  });

  it("shows a suspended one, an ended one, which may subscribe again, and none bought, as Free", () => {
    expect(planStatus({ plan: 'pro', source: 'STRIPE', state: 'SUSPENDED', periodEnd: '2026-11-23T12:00:00Z' })).toMatchObject({ state: 'Suspended', stripe: true, subscribe: false });
    expect(planStatus({ plan: 'pro', source: 'STRIPE', state: 'CANCELLED', periodEnd: '2026-11-23T12:00:00Z' })).toEqual({ name: 'Pro', state: 'Ended', stripe: true, subscribe: true });
    expect(planStatus({ plan: 'enterprise', state: 'ACTIVE' })).toEqual({ name: 'Free', state: 'Active', stripe: false, subscribe: true });
    expect(planStatus({ plan: 'pro', source: 'GOOGLE_CLOUD', state: 'ACTIVE' })).toMatchObject({ name: 'Pro', stripe: false, subscribe: false });
  });

  it('names plans', () => {
    expect([planName('pro'), planName(undefined), planName(' ')]).toEqual(['Pro', 'Free', 'Free']);
  });
});
