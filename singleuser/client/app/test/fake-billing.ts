// A stand-in for the paid side's billing calls, which the free build doesn't have: the account
// service's billing routes, as the paid side calls them, so that the app's tests of subscribing,
// the plan and the credit packs run without it. A refusal rejects with a FakeBillingError, with
// its status and reason, and a checkout or the billing portal answers only Stripe's own pages.
import type { BillingCalls, BillingContract, BillingOffer, BillingPlan, BillingSend, CreditPack } from '../src/paid-slots.ts';

/** A refusal or a failure of a billing call, with its HTTP status and the reason it gave. */
export class FakeBillingError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const isStripePage = (text: string) => /^https:\/\/(checkout|billing)\.stripe\.com\//.test(text);

async function answerOf<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => undefined)) as { error?: unknown } | undefined;
  if (!response.ok || typeof body !== 'object' || body === null) {
    throw new FakeBillingError(response.status, typeof body?.error === 'string' ? body.error : `Billing answered ${response.status}`);
  }
  return body as T;
}

function calls(send: BillingSend): BillingCalls {
  const page = async (path: string, body: object) => {
    const { url } = await answerOf<{ url?: unknown }>(await send(path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }));
    if (typeof url !== 'string' || !isStripePage(url)) throw new FakeBillingError(502, 'Billing answered a page that isn’t Stripe’s');
    return url;
  };
  const catalogue = async (currency?: string) => {
    const path = currency === undefined ? '/v1/billing/prices' : `/v1/billing/prices?currency=${encodeURIComponent(currency)}`;
    const { prices, packs } = await answerOf<{ prices?: unknown; packs?: unknown }>(await send(path, { method: 'GET' }));
    return { prices: Array.isArray(prices) ? (prices as BillingOffer[]) : [], packs: Array.isArray(packs) ? (packs as CreditPack[]) : [] };
  };
  return {
    plan: async () => answerOf<BillingPlan>(await send('/v1/billing/plan', { method: 'GET' })),
    prices: async (currency) => (await catalogue(currency)).prices,
    catalogue,
    checkout: (price, currency) => page('/v1/billing/checkout', { price, ...(currency !== undefined && { currency }) }),
    portal: () => page('/v1/billing/portal', {}),
  };
}

export const FAKE_BILLING: BillingContract = {
  calls,
  errorStatus: (problem) => (problem instanceof FakeBillingError ? problem.status : undefined),
};
