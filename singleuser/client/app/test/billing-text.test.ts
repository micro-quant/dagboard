// What the account pages show of a plan and a price, and the currency a buyer pays in.
import { describe, expect, it } from 'vitest';
import { buyerCurrency, offerText, planName, planStatus, priceText, taxMark } from '../src/account/billing-text.ts';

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

  it('names plans and prices', () => {
    expect([planName('pro'), planName(undefined), planName(' ')]).toEqual(['Pro', 'Free', 'Free']);
    expect(offerText({ price: 'p', plan: 'pro', amount: 900, currency: 'eur', interval: 'month', interval_count: 1 })).toBe('€9.00 a month');
    expect(offerText({ price: 'p', plan: 'pro', amount: 9000, currency: 'usd', interval: 'month', interval_count: 12 })).toBe('$90.00 every 12 months');
    expect(offerText({ price: 'p', plan: 'pro', amount: 900, currency: 'jpy', interval: 'year', interval_count: 1 })).toBe('¥900 a year');
  });

  it("marks an amount by the service's tax flag, never by its currency", () => {
    const plus = { price: 'p', plan: 'plus', amount: 1300, currency: 'eur', interval: 'month', interval_count: 1 };
    expect(offerText({ ...plus, taxInclusive: true })).toBe('€13.00 a month incl. VAT');
    expect(offerText({ ...plus, amount: 1000, currency: 'usd', taxInclusive: false })).toBe('$10.00 a month + tax');
    expect(offerText({ ...plus, taxInclusive: false })).toBe('€13.00 a month + tax');
    expect(priceText({ amount: 600, currency: 'gbp', taxInclusive: true })).toBe('£6.00 incl. VAT');
    expect(priceText({ amount: 500, currency: 'usd', taxInclusive: false })).toBe('$5.00 + tax');
    expect([taxMark({}), priceText({ amount: 500, currency: 'usd' })]).toEqual([undefined, '$5.00']);
  });
});

describe('buyerCurrency', () => {
  it('is pounds in the UK, euros in the EU and where the euro is used, and dollars elsewhere', () => {
    expect(['Europe/London', 'Europe/Jersey'].map(buyerCurrency)).toEqual(['gbp', 'gbp']);
    expect(['Europe/Rome', 'Europe/Dublin', 'Atlantic/Canary', 'Europe/Warsaw', 'Europe/Monaco'].map(buyerCurrency)).toEqual(['eur', 'eur', 'eur', 'eur', 'eur']);
    expect(['Indian/Reunion', 'America/Martinique', 'America/Cayenne', 'Indian/Mayotte', 'America/St_Barthelemy'].map(buyerCurrency)).toEqual(['eur', 'eur', 'eur', 'eur', 'eur']);
    expect(['America/New_York', 'Asia/Tokyo', 'Europe/Zurich', 'UTC'].map(buyerCurrency)).toEqual(['usd', 'usd', 'usd', 'usd']);
  });
});
