// @vitest-environment jsdom
// A subscriber's managed AI, in one long journey on the managed AI's fixtures
// (managed-ai-fixtures.ts): once the credits run out, a pack bought from the assistant's panel
// through Stripe's Checkout, which, once its webhook adds the credits, shows on the return to Pro &
// Enterprise, and the assistant then takes questions on them again. It takes more than 5 s on a
// slow runner, so the slow suite runs it; managed-ai.test.tsx has the managed AI's other tests.
import { useAssistantCreditsStore } from '@microquant/ui-core/core/ai-assistant/credits/useAssistantCredits.ts';
import { describe, expect, it, vi } from 'vitest';
import { click, closeApp, eventually, find, openApp } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';
import { CHECKOUT_KEY } from '../src/account/subscribe.ts';
import { ask, assign, billing, CHECKOUT_PAGE, MICRO, openAssistant, PACK, packPaid, panelShows, service, signedIn } from './managed-ai-fixtures.ts';

// A build that offers sign-in, with the fake of Firebase Auth
vi.mock('../src/account/config.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), ACCOUNT: (await import('./managed-ai-account.ts')).ACCOUNT }));
vi.mock('../src/account/firebase.ts', async () => ({ accountAuth: (await import('./managed-ai-account.ts')).accountAuth }));
// A build with the paid side, whose rate card, plans' titles and billing calls are the tests' own
vi.mock('../src/paid.ts', async () => {
  const { FAKE_PLAN_TITLES, FAKE_RATE_CARD } = await import('@microquant/contracts/managed-ai-testing');
  const { FAKE_BILLING } = await import('./fake-billing.ts');
  return { PAID: { offers: {}, marketplaces: [], rateCard: FAKE_RATE_CARD, planTitles: FAKE_PLAN_TITLES, interest: null, billing: FAKE_BILLING } };
});
// A build that offers subscribing, so the offer at zero has the packs and a bigger plan
vi.mock('../src/account/subscribe.ts', async (importOriginal) => {
  const { LEGAL } = await import('../src/legal.ts');
  const { ACCOUNT } = await import('./managed-ai-account.ts');
  return { ...(await importOriginal<object>()), BILLING: { config: ACCOUNT, documents: LEGAL.filter(({ path }) => path === 'terms') } };
});

describe("a subscriber's managed AI", () => {
  it('buys a pack from the panel, and back from Checkout, the banked credits rise and questions are taken again', async () => {
    signedIn();
    service.credits = { ...service.credits, usedMicrocredits: 1000 * MICRO, topUpMicrocredits: 0, balanceMicrocredits: 0, available: false };
    service.answer([{ type: 'text', text: 'On your new credits.' }]);
    await openAssistant();
    await find('[data-testid="assistant-credits"]');
    await ask('Explain this dagboard');
    await click(await find('[data-testid="assistant-credits-ran-out"] button', 'Buy 500 credits, €7.00 incl. VAT'));
    await eventually(() => expect(assign).toHaveBeenCalledWith(CHECKOUT_PAGE));
    expect(billing.find(({ path }) => path === '/v1/billing/checkout')).toEqual({ method: 'POST', path: '/v1/billing/checkout', body: { price: PACK.price, currency: 'eur' } });
    expect(JSON.parse(sessionStorage.getItem(CHECKOUT_KEY)!)).toEqual({ kind: 'pack', banked: 0 });

    // Stripe comes back to Pro & Enterprise; the webhook lands while the page waits
    closeApp();
    useAssistantCreditsStore.setState({ ranOutIn: undefined });
    await openApp('/pro?checkout=done');
    const tier = await find('[data-tier="individual"]');
    await find('[data-testid="billing-packs-waiting"]', 'Adding your credits…');
    packPaid();
    await eventually(() => expect(tier.querySelector('[data-testid="billing-wallet-pack"]')?.textContent).toBe('Packs: 500 left'));
    expect(sessionStorage.getItem(CHECKOUT_KEY)).toBeNull();

    // The assistant reads them again, in its panel, open as it was
    await openApp('/dagboards/prices');
    await eventually(async () => expect((await find('[data-testid="assistant-credits"]')).textContent).toBe('500 credits left'));
    expect((await find('[data-testid="assistant-credits-detail"]')).textContent).toBe('0 monthly · 500 banked');
    await ask('Explain this dagboard');
    await panelShows('On your new credits.');
  });
});
