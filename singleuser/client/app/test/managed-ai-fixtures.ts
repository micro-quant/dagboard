// The fixtures of the managed AI's tests, managed-ai.test.tsx, on the app's harness: before each
// test, a fake of the account service's AI routes, a record of any call to its billing routes, and
// the vendor's API, which answers the user's own key, behind a stub of fetch that lets no other
// request out. The test files mock the build's account settings, its paid side and Firebase Auth
// (managed-ai-account.ts) before this module loads, so it reads the mocked modules.
import { FakeManagedAi } from '@microquant/contracts/managed-ai-testing';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { useAssistantCreditsStore } from '@microquant/ui-core/core/ai-assistant/credits/useAssistantCredits.ts';
import { act } from 'react';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { subscriberAccess } from '../src/account/access.ts';
import { SIGNED_IN_KEY } from '../src/account/config.ts';
import { click, closeApp, eventually, find, giveAccount, openApp, typeInto, type OpenApp } from './app.tsx';
import { ACCOUNT, fake } from './managed-ai-account.ts';

export const TOKEN = 'token-for-ada@example.com';
export const KEY = 'sk-ant-api03-managed-app-test-key';

export let service: FakeManagedAi;
/** The keys the vendor's API was called with. */
export let vendorKeys: string[];
/** The requests to the account service's billing routes, by method, path and body. */
export let billing: { method: string; path: string; body?: unknown }[];

/** The account service's billing routes, which answer nothing, as while billing is off: the tests check none is called. */
function billingRoute(path: string, init?: RequestInit): Response {
  billing.push({ method: init?.method ?? 'GET', path, ...(typeof init?.body === 'string' && { body: JSON.parse(init.body) as unknown }) });
  return Response.json({ error: 'Not found' }, { status: 404 });
}

beforeEach(() => {
  giveAccount(subscriberAccess());
  fake.current = undefined;
  fake.started = 0;
  service = new FakeManagedAi({ origin: ACCOUNT.service, token: TOKEN });
  vendorKeys = [];
  billing = [];
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith(`${ACCOUNT.service}/v1/billing/`)) return billingRoute(new URL(url).pathname, init);
    if (url.startsWith(ACCOUNT.service)) return service.fetch(input, init);
    if (url.startsWith('https://api.anthropic.com/')) {
      vendorKeys.push(String(new Headers(init?.headers).get('x-api-key')));
      return Response.json({ id: 'msg_1', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'With your key.' }], stop_reason: 'end_turn' });
    }
    if (url.startsWith('http')) throw new Error(`no request to ${url} in this test`);
    return real(input, init);
  });
});

afterEach(() => {
  closeApp();
  useAssistantCreditsStore.setState({ model: undefined, costs: {}, ranOutIn: undefined });
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

/** A subscriber signed in in this browser, as the sign-in leaves them. */
export function signedIn() {
  fake.current = 'ada@example.com';
  localStorage.setItem(SIGNED_IN_KEY, '1');
}

/** Opens the assistant's panel beside a dagboard, from its toolbar. */
export async function openAssistant(): Promise<OpenApp> {
  const app = await openApp('/~');
  await app.backend.dagboardRepository.put(
    { org: '_root', bucket: '_private', id: 'prices' }, settingsAndLayouts as unknown as DagboardJson, { singleValue: { description: 'Prices' } },
  );
  await openApp('/dagboards/prices');
  await click(await find('[aria-label="Open AI assistant"]'));
  return app;
}

export const panelInput = () => find<HTMLInputElement>('input[aria-label="Ask the assistant"]');
/** Waits until the panel shows `text`. */
export const panelShows = (text: string) => eventually(() => expect(document.querySelector('aside')?.textContent).toContain(text));

/** Asks the assistant's panel `question`, as the user does with Enter. */
export async function ask(question: string) {
  const input = await panelInput();
  await typeInto(input, question);
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
}
