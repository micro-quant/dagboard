// What the account pages show of billing, in the chosen language: a plan's name and status, a
// day, an amount with its tax mark, a price with how often it bills, and the currency a buyer pays
// in, by where they are. The calls and their answers' shapes are the paid side's, from #paid
// (paid-slots.ts).
import { formatsOr, localeTimeZone, t } from '@microquant/model/core/i18n/locale';
import type { BillingOffer, BillingPlan } from '../paid-slots.ts';

/** What a page shows of a plan. */
export interface PlanStatus {
  /** The plan's name, such as Pro, or Free for none. */
  name: string;
  state: 'Active' | 'Suspended' | 'Ended';
  /** When it renews or ends, such as "Renews on 22 November 2026", for a plan with a period that hasn't ended. */
  period?: string;
  /** Whether it was bought through Stripe, so Stripe's billing portal manages it. */
  stripe: boolean;
  /** Whether a subscription through Stripe can be bought: there's none bought anywhere, or it ended. */
  subscribe: boolean;
}

/** A plan's name as a page shows it: `pro` becomes Pro, and none Free. */
export function planName(plan: string | undefined): string {
  const id = plan?.trim() || 'free';
  return id === 'free' ? t('Free') : id[0]!.toUpperCase() + id.slice(1);
}

/** A day as a page shows it, such as 22 November 2026, in UTC, as Stripe bills, in the chosen formats once there are. */
export function dayText(time: string): string {
  return new Date(time).toLocaleDateString(formatsOr('en-GB'), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** What a page shows of `plan`. */
export function planStatus(plan: BillingPlan): PlanStatus {
  const state = plan.state === 'SUSPENDED' ? 'Suspended' : plan.state === 'CANCELLED' ? 'Ended' : 'Active';
  const source = plan.source ?? 'SOURCE_UNSPECIFIED';
  const period =
    plan.periodEnd && state !== 'Ended'
      ? plan.endsAtPeriodEnd
        ? t('Ends on {day}', { day: dayText(plan.periodEnd) })
        : t('Renews on {day}', { day: dayText(plan.periodEnd) })
      : undefined;
  return {
    name: source === 'SOURCE_UNSPECIFIED' ? t('Free') : planName(plan.plan),
    state,
    ...(period !== undefined && { period }),
    stripe: source === 'STRIPE',
    subscribe: source === 'SOURCE_UNSPECIFIED' || state === 'Ended',
  };
}

/** An amount in the currency's smallest unit, such as cents, as a page shows it, such as €9.00. */
export function moneyText(amount: number, currency: string): string {
  const code = currency.toUpperCase();
  try {
    const format = new Intl.NumberFormat(formatsOr('en-US'), { style: 'currency', currency: code });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    return format.format(amount / 10 ** digits);
  } catch {
    return `${amount} ${code}`;
  }
}

/**
 * After an amount, whether it includes tax, as the account service says: "incl. VAT" for a
 * tax-inclusive one, as in EUR and GBP, and "+ tax" for one Stripe Tax adds to at checkout, as in
 * USD; none where the service doesn't say, as the billing service's prices.
 */
export function taxMark({ taxInclusive }: { taxInclusive?: boolean }): string | undefined {
  return taxInclusive === undefined ? undefined : taxInclusive ? t('incl. VAT') : t('+ tax');
}

/** `text`, a price, followed by its tax mark, where it has one. */
const withTax = (text: string, priced: { taxInclusive?: boolean }) => {
  const mark = taxMark(priced);
  return mark === undefined ? text : t('{price} {tax}', { price: text, tax: mark });
};

/** A credit pack's or a plan's amount as a page shows it, with its tax mark, such as €13.00 incl. VAT or $10.00 + tax. */
export function priceText(priced: { amount: number; currency: string; taxInclusive?: boolean }): string {
  return withTax(moneyText(priced.amount, priced.currency), priced);
}

/** A price as a page shows it, such as €13.00 a month incl. VAT, or $90.00 every 12 months + tax. */
export function offerText(offer: BillingOffer): string {
  return withTax(
    t(
      '{price} {interval, select, day {{count, plural, =1 {a day} other {every # days}}} week {{count, plural, =1 {a week} other {every # weeks}}} year {{count, plural, =1 {a year} other {every # years}}} other {{count, plural, =1 {a month} other {every # months}}}}',
      { price: moneyText(offer.amount, offer.currency), interval: offer.interval, count: offer.interval_count },
    ),
    offer,
  );
}

/** The time zones of the UK and its Crown Dependencies, where buyers pay in pounds. */
const POUND_ZONES = new Set(['Europe/London', 'Europe/Belfast', 'Europe/Guernsey', 'Europe/Isle_of_Man', 'Europe/Jersey', 'GB', 'GB-Eire']);

/** The time zones of the EU's member states, and of the other places that use the euro, where buyers pay in euros. */
const EURO_ZONES = new Set([
  'Africa/Ceuta', 'America/Cayenne', 'America/Guadeloupe', 'America/Marigot', 'America/Martinique', 'America/Miquelon',
  'America/St_Barthelemy', 'Asia/Famagusta', 'Asia/Nicosia', 'Atlantic/Azores', 'Atlantic/Canary', 'Atlantic/Madeira', 'Eire',
  'Europe/Amsterdam', 'Europe/Andorra', 'Europe/Athens', 'Europe/Berlin', 'Europe/Bratislava', 'Europe/Brussels', 'Europe/Bucharest',
  'Europe/Budapest', 'Europe/Busingen', 'Europe/Copenhagen', 'Europe/Dublin', 'Europe/Helsinki', 'Europe/Lisbon', 'Europe/Ljubljana',
  'Europe/Luxembourg', 'Europe/Madrid', 'Europe/Malta', 'Europe/Mariehamn', 'Europe/Monaco', 'Europe/Nicosia', 'Europe/Paris',
  'Europe/Podgorica', 'Europe/Prague', 'Europe/Riga', 'Europe/Rome', 'Europe/San_Marino', 'Europe/Sofia', 'Europe/Stockholm',
  'Europe/Tallinn', 'Europe/Vatican', 'Europe/Vienna', 'Europe/Vilnius', 'Europe/Warsaw', 'Europe/Zagreb', 'Indian/Kerguelen',
  'Indian/Mayotte', 'Indian/Reunion', 'Poland', 'Portugal',
]);

/**
 * The currency a buyer pays in, by where they are, as their time zone says, the one chosen in
 * Settings → Language or the system's: pounds in the UK, euros in the EU and the euro's other
 * places, and dollars elsewhere. The prices route answers each price in it where the price is sold
 * in it, and else in the price's own.
 */
export function buyerCurrency(timeZone: string | undefined = localeTimeZone() ?? Intl.DateTimeFormat().resolvedOptions().timeZone): string {
  return timeZone === undefined ? 'usd' : POUND_ZONES.has(timeZone) ? 'gbp' : EURO_ZONES.has(timeZone) ? 'eur' : 'usd';
}
