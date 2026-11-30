// @vitest-environment jsdom
// Local AI apps in a page that loaded before this browser turned them on, against a fake relay: the
// page gave what they need to start but started nothing, so Settings → AI starts them when the user
// turns the switch on, and the status, the pairing code, the sidebar's AI app and the tab's panel
// then show without a reload, on the same settings. A file of its own, since what started stays for the page.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LOCAL_AI_KEY } from '../src/flags.ts';
import { LOCAL_AI_KEYS } from '../src/local-ai/settings.ts';
import { giveLocalAi, localAi } from '../src/local-ai/started.ts';
import { StartedLocalAiPanel } from '../src/local-ai/StartedLocalAiPanel.tsx';
import { click, closeApp, eventually, find, openApp, openSettingsFromSidebar, typeInto } from './app.tsx';
import { fakeOpen, type FakeSocket } from './fake-relay.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let sockets: FakeSocket[];
const latest = () => sockets.at(-1)!;

beforeEach(() => {
  sockets = [];
  localStorage.clear();
});

afterEach(() => {
  localAi()?.connection.close();
  closeApp();
});

it('start when the switch is turned on in a page that started none, and show the pairing code and the panel without a reload', async () => {
  const run = vi.fn(async (name: string) => ({ output: `${name} output`, isError: false }));
  // The page loads with local AI apps off in this browser, so it gives what they need but starts nothing
  await openApp('/', (router) => giveLocalAi({ operations: { run }, navigate: (path) => void router.navigate({ to: path }), changed: vi.fn(), open: fakeOpen(sockets) }));
  const panelRoot = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () =>
    panelRoot.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <StartedLocalAiPanel />
        </MantineEmotionProvider>
      </MantineProvider>,
    ),
  );
  const panel = () => document.querySelector<HTMLElement>('[aria-label="dagboard.ai\'s calls"]');
  const footCards = () => [...document.querySelectorAll('[data-testid="sidebar"] button')].map((it) => it.textContent).filter((text) => text === 'Set up AINot set up' || text === 'AI appConnected');
  try {
    // Once the AI's status is read
    await eventually(() => expect(footCards()).toEqual(['Set up AINot set up']));
    // Then this browser turns them on, and the user opens Settings → AI
    localStorage.setItem(LOCAL_AI_KEY, 'on');
    await openSettingsFromSidebar('ai');
    await click(await find('[data-testid="settings-section"] [role="tab"]', 'Use dagboard.ai from an AI app'));
    const toggle = await find<HTMLInputElement>('[data-testid="local-ai"] input[type="checkbox"]');
    expect(toggle.checked).toBe(false);
    expect(localAi()).toBeUndefined();
    expect(document.querySelector('[data-testid="local-ai-state"]')).toBeNull();

    await click(toggle);
    const state = await find('[data-testid="local-ai-state"]');
    await eventually(() => expect(state.textContent).toContain('Enter the pairing code'));
    expect(localAi()!.settings.read().on).toBe(true);
    expect(localStorage.getItem(LOCAL_AI_KEYS.on)).toBe('on');

    await typeInto(await find<HTMLInputElement>('[data-testid="settings-section"] input[placeholder="Such as 7K2Q-M9XD"]'), '7K2Q-M9XD');
    await click(await find('[data-testid="settings-section"] button', 'Pair'));
    expect(latest().url).toBe('ws://127.0.0.1:8787/relay');
    await act(async () => latest().accept());
    expect(latest().sent).toEqual([{ type: 'pair', code: '7K2Q-M9XD' }]);
    await act(async () => latest().receive({ type: 'paired', token: 'secret-token' }));
    await eventually(() => expect(document.querySelector('[data-testid="local-ai-state"]')?.textContent).toBe('Connected. Changes need your confirmation.'));
    // The sidebar's foot says so, in Set up AI's place, and the panel waits for a call
    await eventually(() => expect(footCards()).toEqual(['AI appConnected']));
    expect(panel()).toBeNull();

    // The relay's calls run on the operations the page gave
    await act(async () => latest().receive({ type: 'call', id: 'c1', name: 'list_dagboards', arguments: {}, confirm: false, readOnly: true }));
    await eventually(() => expect(latest().sent.at(-1)).toEqual({ type: 'result', id: 'c1', text: 'list_dagboards output', isError: false }));
    await eventually(() => expect(panel()?.textContent).toContain('AI app connected'));
    expect(run).toHaveBeenCalledWith('list_dagboards', {}, { signal: expect.any(AbortSignal) });

    // Disconnect, in Settings, turns the setting off, which the panel follows
    await click(await find('[data-testid="settings-section"] button', 'Disconnect'));
    await eventually(() => expect(toggle.checked).toBe(false));
    expect(latest().closed).toBe(1000);
    expect(panel()).toBeNull();
    await eventually(() => expect(footCards()).toEqual(['Set up AINot set up']));
  } finally {
    act(() => panelRoot.unmount());
  }
});
