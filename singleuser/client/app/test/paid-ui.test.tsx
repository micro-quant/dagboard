// @vitest-environment jsdom
// The paid side's screens in the app's slots, on the app's harness, with a stand-in for a `#paid`
// that gives them, and a build that offers sign-in, with fakes of Firebase Auth and of the account
// service, so nothing calls either:
// - Learn more lists the paid side's pages, with their badges, in place of the app's own, and
//   each opens beside the sidebar;
// - Settings → Account shows the paid side's part for a subscriber the account service knows;
// - the assistant's panel offers the paid side's offers, then Use your own key, with its note;
// - a language's paid catalog loads with the app's, and adds its messages.
import { chooseLocale, ENGLISH, t } from '@microquant/model/core/i18n/locale';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, closeApp, eventually, find, openApp, openSettingsFromSidebar } from './app.tsx';
import type { AccountAuth, Session } from '../src/account/types.ts';
import type { AccountPanelProps, PaidUi } from '../src/paid-slots.ts';

const ACCOUNT = vi.hoisted(() => ({ apiKey: 'AIzaSyA-fake-key-0123456789', projectId: 'dagboard-test', service: 'https://api.dagboard.ai' }));
const fake = vi.hoisted(() => ({ current: undefined as string | undefined, openedOffer: 0 }));

vi.mock('../src/account/config.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), ACCOUNT }));

vi.mock('../src/account/firebase.ts', () => {
  const session = (email: string): Session => ({ email, verified: true, idToken: async () => `token-for-${email}` });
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
  return { accountAuth: () => auth };
});

// A build whose `#paid` gives the paid side's screens: one page, a part of Settings → Account, an
// offer and a note for the assistant's panel, and a German catalog
vi.mock('../src/paid.ts', async (importOriginal) => {
  const { PAID } = await importOriginal<typeof import('../src/paid.ts')>();
  const { t: translate } = await import('@microquant/model/core/i18n/locale');
  const { createElement: element } = await import('react');
  const ui: PaidUi = {
    pages: [
      {
        path: 'paid-page',
        get title() {
          return translate('A paid page');
        },
        icon: 'tabler:star',
        get badge() {
          return translate('Upcoming');
        },
        load: async () => ({ default: () => element('h1', { id: 'paid-page-title' }, translate('A paid page')) }),
      },
    ],
    accountPanel: async () => ({
      default: ({ config, session }: AccountPanelProps) => element('p', { 'data-testid': 'paid-account-panel' }, `${session.email} on ${config.service}`),
    }),
    useCreditsOffers: () => [{ label: 'Buy credits', onClick: () => (fake.openedOffer += 1) }],
    CreditsNote: () => element('p', { 'data-testid': 'paid-credits-note' }, 'What buying agrees to'),
    catalogs: { de: async () => ({ 'A paid page': 'Eine bezahlte Seite' }) },
  };
  return { PAID: { ...PAID, ui } };
});

const { SIGNED_IN_KEY } = await import('../src/account/config.ts');
const { APP_SHELL_SLOTS } = await import('../src/shell-slots.ts');
const { startLocale } = await import('../src/locale.ts');

const textOf = (element: Element | null | undefined) => element?.textContent?.trim();

beforeEach(() => {
  fake.current = undefined;
  fake.openedOffer = 0;
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith('http')) return real(input, init);
    return url.endsWith('/v1/me') ? Response.json({ subject: `user:${fake.current}` }) : Response.json({ error: 'Not found' }, { status: 404 });
  });
});

afterEach(async () => {
  closeApp();
  vi.restoreAllMocks();
  localStorage.clear();
  await chooseLocale(ENGLISH);
});

/** Learn more's items, by their labels, once its menu is open. */
async function learnMoreItems(): Promise<Element[]> {
  const learnMore = await eventually(() => {
    const found = [...document.querySelectorAll('[data-testid="sidebar"] button')].find((button) => textOf(button)?.startsWith('Learn more'));
    expect(found).toBeDefined();
    return found!;
  });
  await click(learnMore);
  return eventually(() => {
    const items = [...document.querySelectorAll('[role="menuitem"]')];
    expect(items.length).toBeGreaterThan(0);
    return items;
  });
}

/** Renders `node` in a root of its own, and returns its element. */
async function rendered(node: ReactNode): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return host;
}

describe("the paid side's screens", () => {
  it('lists its pages in Learn more, with their badges, in place of the app’s own, and opens each beside the sidebar', async () => {
    const { router } = await openApp('/');
    const items = await learnMoreItems();
    const labels = items.map((item) => textOf(item.querySelector('.mantine-Menu-itemLabel')));
    expect(labels).toContain('A paid page');
    expect(labels).not.toContain('Pro & Enterprise');
    const item = items.find((it) => textOf(it.querySelector('.mantine-Menu-itemLabel')) === 'A paid page')!;
    expect(item.textContent).toContain('Upcoming');
    await click(item);
    await eventually(() => expect(router.state.location.pathname).toBe('/paid-page'));
    await find('#paid-page-title', 'A paid page');
    expect(document.querySelector('[data-testid="sidebar"]')).not.toBeNull();
  });

  it('shows its part of Settings → Account for a subscriber the account service knows', async () => {
    fake.current = 'ada@example.com';
    localStorage.setItem(SIGNED_IN_KEY, '1');
    await openApp('/');
    await openSettingsFromSidebar('account');
    await find('[data-testid="paid-account-panel"]', 'ada@example.com on https://api.dagboard.ai');
  });

  it('offers its offers in the assistant’s panel, then the user’s own key, with its note', async () => {
    const offers: { label: string }[] = [];
    const Offers = () => {
      offers.splice(0, offers.length, ...APP_SHELL_SLOTS.useAssistantCreditsOffers!());
      return null;
    };
    await rendered(createElement(Offers));
    expect(offers.map(({ label }) => label)).toEqual(['Buy credits', 'Use your own key']);
    const note = await rendered(createElement(APP_SHELL_SLOTS.AssistantCreditsNote!));
    expect(textOf(note)).toBe('What buying agrees to');
  });

  it("loads a language's paid catalog with the app's, and adds its messages", async () => {
    startLocale();
    await chooseLocale({ language: 'de', formats: null, timeZone: null });
    expect(t('A paid page')).toBe('Eine bezahlte Seite');
    expect(t('Save')).toBe('Speichern');
  });
});
