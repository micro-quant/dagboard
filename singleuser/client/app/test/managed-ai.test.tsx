// @vitest-environment jsdom
// A subscriber's managed AI, on the app's harness, with a build that offers
// sign-in, a fake of Firebase Auth (the lazy sign-in module) and a fake of the account service's AI
// routes, so nothing calls either:
// - free use loads no Firebase and calls nothing, and the panel asks for a key;
// - a signed-in subscriber with no key of their own is linked by their credits: the panel shows the
//   balance and the plan's models, asks on the credits with the model picked, and shows the cost;
// - at zero, it offers the credit packs the service sells, with a bigger plan, where the
//   build offers subscribing, or the user's own key; a pack bought through Checkout, once its
//   webhook adds the credits, shows on the return, and the assistant takes questions again;
// - with the user's own key, the vendor answers, nothing is charged, and no pack is offered;
// - Settings → AI lists the credits before the key, with the plan's models and their rates, whose
//   choice the managed AI's call names, and keeps each source's model and the saved key
//   when the credits are saved after another provider was only looked at, and shows the source in
//   use rather than the one chosen once the chosen one can't answer, as after signing out.
// managed-ai.slow.test.tsx has the long journey of a pack bought through Checkout, on the same
// fixtures (managed-ai-fixtures.ts).
import { CREDITS_EXHAUSTED } from '@microquant/contracts/managed-ai';
import { FAKE_RATE_CARD } from '@microquant/contracts/managed-ai-testing';
import { formatCredits, planModels } from '@microquant/ui-core/core/ai-assistant/credits/credits.ts';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { click, closeApp, eventually, find, openApp, openSettingsFromSidebar, typeInto } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';
import { SIGNED_IN_KEY } from '../src/account/config.ts';
import { fake } from './managed-ai-account.ts';
import { answerPlan, ask, billing, KEY, openAssistant, panelInput, panelShows, service, signedIn, TOKEN, vendorKeys } from './managed-ai-fixtures.ts';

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

/** Settings → AI's part with the sources and the model. */
const PART = '#settings-part-dagboard-to-ai';
const part = () => find(PART);

/** The part's sources, in their order, each with whether it's chosen. */
async function sources(): Promise<[string, boolean][]> {
  const radios = [...(await part()).querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  return radios.map((radio) => [document.querySelector(`label[for="${radio.id}"]`)!.textContent!, radio.checked]);
}

/** Chooses the source with the label `name`. */
async function choose(name: string) {
  const label = [...(await part()).querySelectorAll('label')].find((it) => it.textContent === name)!;
  await click(document.getElementById(label.htmlFor)!);
}

/** The part's field with the label `name`: its Model by default. */
async function modelField(name = 'Model'): Promise<HTMLInputElement> {
  const label = [...(await part()).querySelectorAll('label')].find((it) => it.textContent === name)!;
  return document.getElementById(label.htmlFor) as HTMLInputElement;
}

/** The options of a select, once it's open. */
async function optionsOf(input: HTMLInputElement): Promise<HTMLElement[]> {
  return eventually(async () => {
    if (input.getAttribute('aria-expanded') !== 'true') {
      await click(input);
    }
    const listbox = document.getElementById(input.getAttribute('aria-controls') ?? '');
    const options = [...(listbox?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
    expect(options.length).toBeGreaterThan(0);
    return options;
  });
}

/** Picks the model whose option starts with `title`. */
async function pickModel(title: string) {
  const field = await modelField();
  await click((await optionsOf(field)).find((it) => it.textContent?.startsWith(title))!);
  await eventually(() => expect(field.value).toBe(title));
}

/** Saves the part, and waits for it to say so. */
async function save() {
  await click(await find(`${PART} button`, 'Save'));
  await find(`${PART} [role="status"]`, 'Saved.');
}

describe("a subscriber's managed AI", () => {
  it('loads no Firebase and calls nothing in free use, and the panel asks for a key', async () => {
    await openAssistant();
    await find('aside h3', 'Set up AI');
    expect(document.querySelector('[data-testid="assistant-credits"]')).toBeNull();
    expect(fake.started).toBe(0);
    expect(service.requests).toEqual([]);
  });

  it('asks on the credits with the model picked, and shows the balance and what the answer cost', async () => {
    signedIn();
    service.answer([{ type: 'text', text: 'On your credits.' }]);
    await openAssistant();
    expect((await find('[data-testid="assistant-credits"]')).textContent).toBe('100 credits left');
    expect((await find('[data-testid="assistant-credits-detail"]')).textContent).toBe('100 monthly · 0 banked');
    expect((await find<HTMLInputElement>('[data-testid="assistant-model"]')).value).toBe('Claude Opus 5.5');

    await ask('Explain this dagboard');
    await panelShows('On your credits.');
    const cost = await find('[data-testid="answer-cost"]');
    expect(cost.textContent).toMatch(/^This answer used [\d.]+ credits$/);
    await eventually(async () => expect((await find('[data-testid="assistant-credits"]')).textContent).not.toBe('100 credits left'));
    expect(service.replies).toHaveLength(1);
    expect(service.requests.every(({ authorization }) => authorization === `Bearer ${TOKEN}`)).toBe(true);
    expect(vendorKeys).toEqual([]);

    // Settings says what's in use
    await openSettingsFromSidebar();
    await eventually(() => expect(document.querySelector('[data-section="ai"]')?.textContent).toMatch(/Claude Opus 5\.5 · AI credits · [\d.]+ credits left/));
  });

  it("offers the packs, a bigger plan or the user's own key once the credits run out", async () => {
    signedIn();
    service.credits = { ...service.credits, balanceMicrocredits: 1, available: true };
    service.answer(() => Response.json({ error: 'Your AI credits have run out', reason: CREDITS_EXHAUSTED, credits: service.credits }, { status: 402 }));
    await openAssistant();
    await find('[data-testid="assistant-credits"]');
    service.credits = { ...service.credits, balanceMicrocredits: 0, available: false };

    await ask('Explain this dagboard');
    const ranOut = await find('[data-testid="assistant-credits-ran-out"]');
    expect(ranOut.textContent).toContain('Your AI credits have run out.');
    await eventually(() =>
      expect([...ranOut.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['Buy 500 credits, €7.00 incl. VAT', 'Get a bigger plan', 'Use your own key']),
    );
    expect(ranOut.querySelector('[data-testid="assistant-pack-terms"]')?.textContent).toBe(
      'Packs expire 12 months after purchase. By buying, you agree to the Terms of Service. You pay by card on Stripe’s page, which shows the price with tax.',
    );
    expect(document.querySelector('input[aria-label="Ask the assistant"]')).toBeNull();

    // The user's own key, in Settings → AI, takes questions again, and they aren't charged
    await click(await find('[data-testid="assistant-credits-ran-out"] button', 'Use your own key'));
    await choose('Own key');
    await typeInto(await find<HTMLInputElement>(`${PART} input[type="password"]`), KEY);
    await save();
    await click(await find('.mantine-Modal-close'));
    await panelInput();
    expect(document.querySelector('[data-testid="assistant-credits-ran-out"]')).toBeNull();
    await ask('Explain this dagboard');
    await panelShows('With your key.');
    expect(vendorKeys).toEqual([KEY]);
    expect(service.replies).toHaveLength(1);
    expect(billing.filter(({ path }) => path === '/v1/billing/checkout')).toEqual([]);
  });

  it('offers no pack once the credits run out without a plan in use, as with a suspended one', async () => {
    signedIn();
    // Its payment failed, so the plan is suspended, while the credits are still the plan's
    answerPlan({ plan: 'pro', source: 'STRIPE', state: 'SUSPENDED', periodEnd: '2026-11-23T00:00:00Z' });
    service.credits = { ...service.credits, balanceMicrocredits: 1, available: true };
    service.answer(() => Response.json({ error: 'Your AI credits have run out', reason: CREDITS_EXHAUSTED, credits: service.credits }, { status: 402 }));
    await openAssistant();
    await find('[data-testid="assistant-credits"]');

    service.credits = { ...service.credits, balanceMicrocredits: 0, available: false };

    await ask('Explain this dagboard');
    const ranOut = await find('[data-testid="assistant-credits-ran-out"]');
    await eventually(() => expect(billing.map(({ path }) => path).sort()).toEqual(['/v1/billing/plan', '/v1/billing/prices']));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect([...ranOut.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['Get a bigger plan', 'Use your own key']);
    expect(ranOut.querySelector('[data-testid="assistant-pack-terms"]')).toBeNull();
  });

  it("asks the vendor with the user's own key, shows no credits and charges nothing, while signed in", async () => {
    signedIn();
    sessionStorage.setItem('microquant.assistant.key', KEY);
    await openAssistant();
    await ask('Explain this dagboard');
    await panelShows('With your key.');
    expect(document.querySelector('[data-testid="assistant-credits"]')).toBeNull();
    expect(vendorKeys).toEqual([KEY]);
    expect(service.requests).toEqual([]);
    expect(billing).toEqual([]);
  });
});

describe('Settings → AI, with a subscriber signed in', () => {
  const status = () => document.querySelector('[data-section="ai"]')?.textContent;

  it("lists AI credits first, with the plan's models and their rates, whose choice the managed AI's call names", async () => {
    signedIn();
    service.answer([{ type: 'text', text: 'On your credits.' }]);
    await openApp('/');
    await openSettingsFromSidebar('ai');
    await eventually(async () => expect(await sources()).toEqual([['AI credits', true], ['Own key', false]]));
    // in a radio group named Source
    const group = (await part()).querySelector('[role="radiogroup"]')!;
    expect(document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent).toBe('Source');
    await eventually(async () => expect((await part()).textContent).toContain('Pro plan · 100 credits left'));
    expect((await part()).textContent).toContain('Billed by the provider.');
    await eventually(async () => expect((await modelField()).value).toBe('Claude Opus 5.5'));
    expect((await optionsOf(await modelField())).map((it) => it.textContent)).toEqual(
      planModels('pro', FAKE_RATE_CARD).map(({ title, rates }) => `${title}${formatCredits(rates.input)} in, ${formatCredits(rates.output)} out`),
    );

    await pickModel('Claude Haiku 5.5');
    await save();
    await eventually(() => expect(status()).toContain('Claude Haiku 5.5 · AI credits · 100 credits left'));
    expect(JSON.parse(localStorage.getItem('microquant.assistant.settings')!)).toMatchObject({ source: 'credits', creditsModel: 'claude-haiku-5-5' });

    // The panel answers with it, and the call names it
    await click(await find('.mantine-Modal-close'));
    await eventually(() => expect(document.querySelector('[data-testid="settings-section"]')).toBeNull());
    await openAssistant();
    await eventually(async () => expect((await find<HTMLInputElement>('[data-testid="assistant-model"]')).value).toBe('Claude Haiku 5.5'));
    await ask('Explain this dagboard');
    await panelShows('On your credits.');
    expect(service.replies.map(({ model }) => model)).toEqual(['claude-haiku-5-5']);
  });

  it("keeps each source's model, and the chosen source is used while the other stays saved", async () => {
    signedIn();
    service.answer([{ type: 'text', text: 'On your credits.' }]);
    await openApp('/');
    await openSettingsFromSidebar('ai');
    await eventually(async () => expect((await modelField()).value).toBe('Claude Opus 5.5'));
    await pickModel('Gemini 3 Flash');
    await save();

    // The own key, with a model of the provider's
    await choose('Own key');
    await eventually(async () => expect((await sources()).map(([, chosen]) => chosen)).toEqual([false, true]));
    await eventually(async () => expect((await modelField()).value).toBe('Claude Opus 5.5'));
    await pickModel('Claude Sonnet 5.5');
    await typeInto(await find<HTMLInputElement>(`${PART} input[type="password"]`), KEY);
    await save();
    await eventually(() => expect(status()).toContain('Claude Sonnet 5.5 · Own key'));

    // Back to the credits, which kept their model, while the key stays saved
    await choose('AI credits');
    await eventually(async () => expect((await modelField()).value).toBe('Gemini 3 Flash'));
    await save();
    await eventually(() => expect(status()).toContain('Gemini 3 Flash · AI credits'));
    expect(sessionStorage.getItem('microquant.assistant.key')).toBe(KEY);
    await choose('Own key');
    await eventually(async () => expect((await modelField()).value).toBe('Claude Sonnet 5.5'));

    // The credits answer, not the key
    await click(await find('.mantine-Modal-close'));
    await eventually(() => expect(document.querySelector('[data-testid="settings-section"]')).toBeNull());
    await openAssistant();
    await ask('Explain this dagboard');
    await panelShows('On your credits.');
    expect(service.replies.map(({ model }) => model)).toEqual(['gemini-3-flash']);
    expect(vendorKeys).toEqual([]);
  });

  it('keeps the saved key when the credits are saved after only looking at another provider', async () => {
    signedIn();
    await openApp('/');
    await openSettingsFromSidebar('ai');
    await choose('Own key');
    await eventually(async () => expect((await sources()).map(([, chosen]) => chosen)).toEqual([false, true]));
    await typeInto(await find<HTMLInputElement>(`${PART} input[type="password"]`), KEY);
    await save();
    await eventually(() => expect(status()).toContain('Own key'));

    // A look at OpenAI, with no key typed, then back to the credits
    await click((await optionsOf(await modelField('Provider'))).find((it) => it.textContent === 'OpenAI')!);
    await eventually(async () => expect((await modelField('Provider')).value).toBe('OpenAI'));
    await choose('AI credits');
    await save();
    await eventually(() => expect(status()).toContain('AI credits'));

    expect(sessionStorage.getItem('microquant.assistant.key')).toContain(KEY);
    expect(localStorage.getItem('microquant.assistant.key')).toContain(KEY);
    expect(JSON.parse(localStorage.getItem('microquant.assistant.settings')!)).toMatchObject({ vendor: 'anthropic', source: 'credits' });
    // Own key shows the saved key's provider again, with the key set
    await choose('Own key');
    await eventually(async () => expect((await find<HTMLInputElement>(`${PART} input[type="password"]`)).placeholder).toContain('Key set'));
    expect((await modelField('Provider')).value).toBe('Anthropic');
  });

  it('shows the own key in use, not the credits chosen, once the subscriber signs out', async () => {
    signedIn();
    await openApp('/');
    await openSettingsFromSidebar('ai');
    await choose('Own key');
    await typeInto(await find<HTMLInputElement>(`${PART} input[type="password"]`), KEY);
    await save();
    await choose('AI credits');
    await save();
    await eventually(() => expect(status()).toContain('AI credits'));
    closeApp();

    fake.current = undefined;
    localStorage.removeItem(SIGNED_IN_KEY);
    await openApp('/');
    await openSettingsFromSidebar('ai');
    await eventually(async () => expect((await find('[data-testid="ai-in-use"]')).textContent).toBe('In use: Claude Opus 5.5 · Own key'));
    await eventually(async () => expect(await sources()).toEqual([['AI credits', false], ['Own key', true]]));
    expect((await find<HTMLInputElement>(`${PART} input[type="password"]`)).placeholder).toContain('Key set');
    expect((await find<HTMLButtonElement>(`${PART} button`, 'Save')).disabled).toBe(false);
  });

  it('says the credits need an account, and links to it, with no one signed in', async () => {
    await openApp('/');
    await openSettingsFromSidebar('ai');
    await eventually(async () => expect(await sources()).toEqual([['AI credits', false], ['Own key', true]]));
    expect((await part()).textContent).toContain('Needs a dagboard.ai account and plan.');
    const radio = (await part()).querySelector<HTMLInputElement>('input[type="radio"][value="credits"]')!;
    expect(radio.disabled).toBe(true);
    await click(await find(`${PART} button`, 'Sign in'));
    await find('[data-testid="settings-section"] h4', 'Account');
    expect(fake.started).toBe(0);
  });
});
