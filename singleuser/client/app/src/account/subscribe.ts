// Billing's calls for a signed-in subscriber, on the account service, which Your data reads to name
// the subscription that deleting the account ends, and to open the billing portal. The calls are
// the paid side's, from #paid (paid-slots.ts): a build without them has no billing, and each call
// rejects as the account service's does while billing is off. Subscribing itself is the paid
// side's screen, which the paid build adds through the app's slots.
import { PAID } from '#paid';
import type { AccountConfig } from './config.ts';
import { accountFetch } from './service.ts';
import type { Session } from './types.ts';
import type { BillingCalls } from '../paid-slots.ts';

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

/** Where Stripe's pages open: in place of the app. Tests watch it. */
export const stripeNavigation = { assign: (url: string) => location.assign(url) };
