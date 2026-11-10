// Subscribing: the SU Subscription, bought by card on Stripe Checkout through the
// account service, for a signed-in subscriber. It's offered only where the build offers sign-in,
// has billing's calls from the paid side (#paid), and the legal list has every document the
// checkout links before paying: the terms, the privacy policy, and cancellation and withdrawal.
// Until then nothing shows, and nothing is asked.
// Credit packs, bought once beside a plan in use, add banked credits that expire 12 months
// after the purchase, and sell through the same Checkout, which comes back to the same page.
import type { AssistantCredits } from '@microquant/api-core';
import { managedCredits } from '@microquant/api-core/managed-ai';
import { PAID } from '#paid';
import { ACCOUNT, type AccountConfig } from './config.ts';
import { accountFetch } from './service.ts';
import type { Session } from './types.ts';
import { LEGAL, type LegalDocument } from '../legal.ts';
import type { BillingCalls } from '../paid-slots.ts';

/** The legal documents a checkout links before paying, by their path in the list, in this order. */
export const CHECKOUT_DOCUMENTS = ['terms', 'privacy', 'withdrawal'] as const;

/** The documents a checkout links, from `list`, or null while it lacks one of them. */
export function checkoutDocuments(list: readonly LegalDocument[] = LEGAL): LegalDocument[] | null {
  const found = CHECKOUT_DOCUMENTS.map((path) => list.find((doc) => doc.path === path));
  return found.every((doc) => doc !== undefined) ? found : null;
}

/** The account service's billing, when this build offers subscribing, or null. */
export const BILLING: { config: AccountConfig; documents: LegalDocument[] } | null = (() => {
  const documents = checkoutDocuments();
  return ACCOUNT !== null && PAID.billing !== null && documents !== null ? { config: ACCOUNT, documents } : null;
})();

/** A build's answer to a billing call where it has none of billing's calls, as the account service's while billing is off. */
class NoBilling extends Error {}

const noBilling = () => Promise.reject(new NoBilling('This build sells nothing'));

/** The calls of a build with none of billing's: each one rejects as a call does while billing is off. */
const NO_BILLING: BillingCalls = { plan: noBilling, prices: noBilling, catalogue: noBilling, checkout: noBilling, portal: noBilling };

/** Billing's calls for the signed-in subscriber, on the account service, with their ID token. */
export function billingFor(config: AccountConfig, session: Session): BillingCalls {
  return PAID.billing === null ? NO_BILLING : PAID.billing.calls((path, init) => accountFetch(config, session, path, init));
}

/** Whether `problem` is the account service's answer while billing is off, no billing route, or a build's with no billing. */
export const billingOff = (problem: unknown) => problem instanceof NoBilling || PAID.billing?.errorStatus(problem) === 404;

/** The subscriber's managed AI credits, on the account service, with their ID token. */
export function creditsFor(config: AccountConfig, session: Session): Promise<AssistantCredits> {
  return managedCredits((path) => accountFetch(config, session, path));
}

/**
 * A checkout under way in this tab: a plan's, whose return waits for the plan, or a credit pack's,
 * whose return waits for the banked credits to rise above `banked`, those before it, when read.
 */
export type CheckoutUnderWay = { kind: 'plan' } | { kind: 'pack'; banked?: number };

/** Where a checkout under way is remembered in this tab, so its return waits for what it bought. */
export const CHECKOUT_KEY = 'dagboard.account.checkout';

/** Remembers, in this tab, that a checkout is under way. */
export function rememberCheckout(checkout: CheckoutUnderWay = { kind: 'plan' }): void {
  try {
    sessionStorage.setItem(CHECKOUT_KEY, JSON.stringify(checkout));
  } catch {
    // Storage it can't write: the return then shows the plan and the credits as they are at once
  }
}

/** The checkout under way in this tab, if any, so the page it returns to waits for what it bought. */
export function pendingCheckout(): CheckoutUnderWay | undefined {
  let text: string | null;
  try {
    text = sessionStorage.getItem(CHECKOUT_KEY);
  } catch {
    return undefined;
  }
  if (text === null) return undefined;
  let kept: { kind?: unknown; banked?: unknown } | null = null;
  try {
    kept = JSON.parse(text) as { kind?: unknown; banked?: unknown } | null;
  } catch {
    // A value it can't read is a plan's, as this tab kept before the packs
  }
  if (kept?.kind === 'pack') return { kind: 'pack', ...(typeof kept.banked === 'number' && { banked: kept.banked }) };
  return { kind: 'plan' };
}

/** Forgets the checkout under way, once its return has shown what it bought. */
export function forgetCheckout(): void {
  try {
    sessionStorage.removeItem(CHECKOUT_KEY);
  } catch {
    // Storage it can't change: the next return waits again, for a short while
  }
}

/**
 * Opens Stripe Checkout for the credit pack `price`, in `currency`, the one its price was answered
 * in, once it has noted the banked credits before it, so the return waits for them to rise.
 * Rejects with the account service's refusal.
 */
export async function buyPack(config: AccountConfig, session: Session, price: string, currency?: string): Promise<void> {
  const banked = await creditsFor(config, session).then(
    (credits) => credits.banked,
    () => undefined,
  );
  const page = await billingFor(config, session).checkout(price, currency);
  rememberCheckout({ kind: 'pack', ...(banked !== undefined && { banked }) });
  stripeNavigation.assign(page);
}

/** Where Stripe's pages open: in place of the app. Tests watch it. */
export const stripeNavigation = { assign: (url: string) => location.assign(url) };
