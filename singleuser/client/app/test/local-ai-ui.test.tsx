// @vitest-environment jsdom
// Local AI apps in the app, against a fake relay: Settings → AI's local AI apps, on the app's
// harness, which say they're coming soon until the build says the server is on npm, or the browser
// turns them on, then lead with Claude Desktop's extension, of the server's own version, and are
// off by default, say what the browser will ask before the tab first connects, ask for the pairing
// code the first time, say when it's connected, and disconnect; and the tab's panel, which shows
// only while an AI app is connected and once it made a call, with the write the user confirms
// there, whose result goes back to the relay, Close, until the next call, closing itself a few
// seconds after the calls are done unless the user is reading it, its place above edit mode's +
// and beside the docked assistant, and Disconnect. And Settings → AI's AI apps on the internet,
// off by default, which make the connector URL, connect to the hosted relay, and make a new URL.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../src/config.ts';
import { LOCAL_AI_KEY, localAiOn } from '../src/flags.ts';
import { localAi, startLocalAi, type LocalAi } from '../src/local-ai/local-ai.ts';
import { AssistantSetup } from '../src/local-ai/AssistantSetup.tsx';
import { LocalAiPanel, SHOWN_AFTER_CALLS } from '../src/local-ai/LocalAiPanel.tsx';
import { LOCAL_AI_KEYS, localAiStore, REMOTE_AI_KEYS } from '../src/local-ai/settings.ts';
import { AI_APPS_PART, AI_WEB_PART } from '../src/ai-settings.tsx';
import { click, closeApp, eventually, find, openApp, openSettingsFromSidebar, pickAiWay, typeInto } from './app.tsx';
import { fakeOpen, memoryStorage, type FakeSocket } from './fake-relay.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let sockets: FakeSocket[];
const latest = () => sockets.at(-1)!;

beforeEach(() => {
  sockets = [];
  localStorage.clear();
});

afterEach(() => {
  localAi()?.connection.close();
  localAi()?.remote?.connection.close();
});

/** Opens Settings → AI from the sidebar, at one of its ways: by default, the AI apps on this computer. */
async function openAiApps(way = AI_APPS_PART) {
  await openSettingsFromSidebar('ai');
  await pickAiWay(way);
}

describe("Settings → AI's AI apps on the internet", () => {
  const remote = () => find('[data-testid="remote-ai"]');
  const remoteToggle = () => document.querySelector<HTMLInputElement>('[data-testid="remote-ai-switch"]');
  const url = () => document.querySelector<HTMLInputElement>('[data-testid="remote-ai-url"]')?.value;
  const remoteState = () => document.querySelector('[data-testid="remote-ai-state"]')?.textContent;

  afterEach(() => closeApp());

  it('are off by default, then make the connector URL, connect to the hosted relay, and make a new URL that ends the old one', async () => {
    await openApp('/~', (router) =>
      startLocalAi({ operations: { run: vi.fn() }, navigate: (path) => void router.navigate({ to: path }), changed: vi.fn(), open: fakeOpen(sockets) }),
    );
    await openAiApps(AI_WEB_PART);
    const shown = await remote();
    await eventually(() => expect(shown.textContent).toContain('Let AI apps on the internet use this workspace'));
    expect(shown.textContent).toContain('Connects to relay.dagboard.ai');
    expect(remoteToggle()!.checked).toBe(false);
    expect(url()).toBeUndefined();
    expect(sockets).toEqual([]);

    await click(remoteToggle()!);
    const key = localStorage.getItem(REMOTE_AI_KEYS.token)!;
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await eventually(() => expect(url()).toBe(`https://relay.dagboard.ai/mcp/${key}`));
    expect(shown.textContent).toContain('Add custom connector');
    expect(shown.textContent).toContain('anyone with it can use your workspace');
    // Claude's own page of connectors, a click away, in a new tab
    const claude = shown.querySelector<HTMLAnchorElement>('[data-testid="remote-ai-claude"]')!;
    expect([claude.href, claude.target]).toEqual(['https://claude.ai/customize/connectors', '_blank']);
    expect(latest().url).toBe('wss://relay.dagboard.ai/relay');
    await act(async () => latest().accept());
    expect(latest().sent).toEqual([{ type: 'hello', token: key }]);
    await act(async () => latest().receive({ type: 'ready' }));
    await eventually(() => expect(remoteState()).toContain('Connected to relay.dagboard.ai'));
    // The local AI apps stay off
    expect(localStorage.getItem(LOCAL_AI_KEYS.on)).toBeNull();

    const first = latest();
    await click(await find('[data-testid="remote-ai-new-url"]'));
    const next = localStorage.getItem(REMOTE_AI_KEYS.token)!;
    expect(next).not.toBe(key);
    await eventually(() => expect(url()).toBe(`https://relay.dagboard.ai/mcp/${next}`));
    expect(first.closed).toBe(1000);
    await act(async () => latest().accept());
    expect(latest().sent).toEqual([{ type: 'hello', token: next }]);

    await click(remoteToggle()!);
    await eventually(() => expect(url()).toBeUndefined());
    expect(latest().closed).toBe(1000);
  });
});

describe("Settings → AI's local AI apps", () => {
  const section = () => find('#settings-part-ai-to-dagboard');
  const state = () => document.querySelector('[data-testid="local-ai-state"]')?.textContent;
  const toggle = () => document.querySelector<HTMLInputElement>('[data-testid="local-ai"] input[type="checkbox"]');

  const built = APP_CONFIG.mcpOnNpm;
  const extensionUrl = APP_CONFIG.mcpExtensionUrl;

  afterEach(() => {
    closeApp();
    APP_CONFIG.mcpOnNpm = built;
    APP_CONFIG.mcpExtensionUrl = extensionUrl;
  });

  it('are on in the app as built, since the server is on npm', () => {
    expect(APP_CONFIG.mcpOnNpm).toBe(true);
    expect(localAiOn()).toBe(true);
  });

  it("link the extension of the MCP server's own version, from its release, which the docs name", () => {
    // The server's own folder, beside the app's, which the test runs from
    const { version } = JSON.parse(readFileSync(join(process.cwd(), '../../mcp/package.json'), 'utf8')) as { version: string };
    expect(APP_CONFIG.mcpExtensionUrl).toBe(`https://github.com/micro-quant/dagboard/releases/download/mcp/v${version}/dagboard-ai.mcpb`);
    // The docs page's setup names the file, and sends the reader to Settings for it, since the docs link no source
    expect(readFileSync(join(process.cwd(), 'src/docs/assistant.html'), 'utf8')).toContain('<code>dagboard-ai.mcpb</code>');
  });

  it('offer only the AI built into dagboard.ai until the server is on npm, and how to add it once the build says it is', async () => {
    delete APP_CONFIG.mcpOnNpm;
    expect(localAiOn()).toBe(false);
    await openApp('/~');
    await openSettingsFromSidebar('ai');
    // The AI built into dagboard.ai alone, with no choice of ways
    const settings = await find('[data-testid="settings-section"]');
    await find('#settings-part-dagboard-to-ai');
    expect(settings.querySelector('[data-way]')).toBeNull();
    expect(document.querySelector('#settings-part-ai-to-dagboard')).toBeNull();
    // No AI app named before it ships
    for (const app of ['Claude', 'ChatGPT', 'Cursor', 'MCP']) expect(settings.textContent).not.toContain(app);
    expect(toggle()).toBeNull();
    closeApp();

    APP_CONFIG.mcpOnNpm = true;
    expect(localAiOn()).toBe(true);
    await openApp('/~');
    await openAiApps();
    const shown = await section();
    await eventually(() => expect(shown.textContent).toContain('Add dagboard.ai to your AI app'));
    expect(shown.textContent).not.toContain('Coming soon');
    expect(toggle()!.checked).toBe(false);
  });

  it("lead with Claude Desktop's extension, which needs no terminal, then a way for each other app, or skip it in a build that links none", async () => {
    APP_CONFIG.mcpOnNpm = true;
    await openApp('/~');
    await openAiApps();
    let shown = await section();
    const apps = () => [...shown.querySelectorAll<HTMLInputElement>('[data-app]')];
    const pick = async (app: string) => click(shown.querySelector<HTMLElement>(`[data-app="${app}"]`)!);
    const command = () => shown.querySelector<HTMLInputElement>('input[aria-label="Command"]')?.value;
    const link = (name: string) => [...shown.querySelectorAll<HTMLAnchorElement>('a')].find((it) => it.textContent === name);
    await eventually(() => expect(apps().map((it) => it.dataset.app)).toEqual(['claude-desktop', 'claude-code', 'cursor', 'vs-code', 'other']));
    const extension = await find<HTMLAnchorElement>('[data-testid="local-ai-extension"]');
    expect(extension.textContent).toBe('Download the extension');
    expect(extension.href).toBe(APP_CONFIG.mcpExtensionUrl);
    expect(extension.href).toMatch(/\/dagboard-ai\.mcpb$/);
    expect(shown.textContent).toContain('Open the file to install it in Claude Desktop. No terminal needed.');

    // Claude Code's command, as the docs give it, to copy
    await pick('claude-code');
    await eventually(() => expect(command()).toBe('claude mcp add dagboard-ai -- npx -y @micro-quant/mcp'));
    // Cursor's and VS Code's links, which add the server with the same command
    await pick('cursor');
    const cursor = await eventually(() => link('Add to Cursor')!);
    const cursorUrl = new URL(cursor.href);
    expect(`${cursorUrl.protocol}//${cursorUrl.host}${cursorUrl.pathname}`).toBe('cursor://anysphere.cursor-deeplink/mcp/install');
    expect(cursorUrl.searchParams.get('name')).toBe('dagboard-ai');
    expect(JSON.parse(atob(cursorUrl.searchParams.get('config')!))).toEqual({ command: 'npx', args: ['-y', '@micro-quant/mcp'] });
    await pick('vs-code');
    const vsCode = await eventually(() => link('Add to VS Code')!);
    expect(vsCode.href.startsWith('vscode:mcp/install?')).toBe(true);
    expect(JSON.parse(decodeURIComponent(vsCode.href.slice('vscode:mcp/install?'.length)))).toEqual({ name: 'dagboard-ai', command: 'npx', args: ['-y', '@micro-quant/mcp'] });
    // Any other app: the command alone
    await pick('other');
    await eventually(() => expect(command()).toBe('npx -y @micro-quant/mcp'));
    closeApp();

    delete APP_CONFIG.mcpExtensionUrl;
    await openApp('/~');
    await openAiApps();
    shown = await section();
    await eventually(() => expect(apps().map((it) => it.dataset.app)).toEqual(['claude-code', 'cursor', 'vs-code', 'other']));
    expect(command()).toBe('claude mcp add dagboard-ai -- npx -y @micro-quant/mcp');
    expect(document.querySelector('[data-testid="local-ai-extension"]')).toBeNull();
  });

  it('are on, in a build without the setting, in a browser that turns them on, and off for any other value or with no storage', () => {
    localStorage.setItem(LOCAL_AI_KEY, 'true');
    expect(localAiOn({})).toBe(false);
    localStorage.setItem(LOCAL_AI_KEY, 'on');
    expect(localAiOn({})).toBe(true);
    expect(localAiOn({ mcpOnNpm: false })).toBe(true);
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('The site may not use storage', 'SecurityError');
    });
    expect(localAiOn({})).toBe(false);
    expect(localAiOn({ mcpOnNpm: true })).toBe(true);
    getItem.mockRestore();
  });

  it("is off by default, explains the browser's prompt, pairs with the code, and disconnects", async () => {
    APP_CONFIG.mcpOnNpm = true;
    await openApp('/~', (router) =>
      startLocalAi({ operations: { run: vi.fn() }, navigate: (path) => void router.navigate({ to: path }), changed: vi.fn(), open: fakeOpen(sockets) }),
    );
    await openAiApps();
    const shown = await section();
    await eventually(() => expect(shown.textContent).toContain('Let local AI apps use this workspace'));
    expect(shown.textContent).toContain('If the browser asks to reach devices on your network, allow it.');
    expect(shown.textContent).toContain('ws://127.0.0.1:8787/relay');
    expect(shown.textContent).toContain('npx -y @micro-quant/mcp');
    expect(toggle()!.checked).toBe(false);

    await click(toggle()!);
    await eventually(() => expect(state()).toContain('Enter the pairing code'));
    expect(localStorage.getItem(LOCAL_AI_KEYS.on)).toBe('on');
    expect(sockets).toEqual([]);
    const code = await find<HTMLInputElement>('[data-testid="settings-section"] input[placeholder="Such as 7K2Q-M9XD"]');
    await typeInto(code, '7K2Q-M9XD');
    await click(await find('[data-testid="settings-section"] button', 'Pair'));
    expect(latest().url).toBe('ws://127.0.0.1:8787/relay');
    await act(async () => latest().accept());
    expect(latest().sent).toEqual([{ type: 'pair', code: '7K2Q-M9XD' }]);
    await act(async () => latest().receive({ type: 'paired', token: 'secret-token' }));
    await eventually(() => expect(state()).toBe('Connected. Changes need your confirmation.'));
    expect(localStorage.getItem(LOCAL_AI_KEYS.token)).toBe('secret-token');

    await click(await find('[data-testid="settings-section"] button', 'Disconnect'));
    await eventually(() => expect(toggle()!.checked).toBe(false));
    expect(latest().closed).toBe(1000);
    expect(state()).toBeUndefined();
    // Paired still, for next time
    expect(localStorage.getItem(LOCAL_AI_KEYS.token)).toBe('secret-token');
  });

  it("connects on port 8787 only, whatever port an earlier version kept, offers none to pick, and says when the server doesn't answer", async () => {
    localStorage.setItem(LOCAL_AI_KEY, 'on');
    localStorage.setItem(LOCAL_AI_KEYS.on, 'on');
    localStorage.setItem(LOCAL_AI_KEYS.token, 't');
    localStorage.setItem('microquant.localAi.port', '9001');
    await openApp('/~', () => startLocalAi({ operations: { run: vi.fn() }, navigate: vi.fn(), changed: vi.fn(), open: fakeOpen(sockets) }));
    await openAiApps();
    expect(latest().url).toBe('ws://127.0.0.1:8787/relay');
    await act(async () => latest().drop(1006));
    await eventually(() => expect(state()).toContain('Waiting for the MCP server, which your AI app starts.'));
    // No field for a port: the switch, and the choice of AI app in the first step
    expect((await section()).querySelector('input:not([type="checkbox"]):not([data-app])')).toBeNull();
  });
});

describe("the tab's panel", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    window.matchMedia = vi.fn((query: string) => ({
      matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    }));
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const panel = () => document.querySelector<HTMLElement>('[aria-label="dagboard.ai\'s calls"]');
  const button = (name: string) => [...(panel()?.querySelectorAll('button') ?? [])].find((it) => it.textContent === name);
  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  const callLines = () => panel()?.querySelectorAll('[data-testid="mcp-call"]').length ?? 0;

  async function draw(started: LocalAi) {
    await act(async () =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <LocalAiPanel localAi={started} />
          </MantineEmotionProvider>
        </MantineProvider>,
      ),
    );
  }

  it('shows once a connected AI app makes a call, runs a write once the user confirms it, closes until the next call, and disconnects', async () => {
    const settings = localAiStore(memoryStorage());
    settings.set({ on: true, token: 't' });
    const run = vi.fn(async (name: string) => ({ output: `${name} output`, isError: false }));
    const changed = vi.fn();
    const started = startLocalAi({ operations: { run }, navigate: vi.fn(), changed, settings, open: fakeOpen(sockets) });
    await draw(started);
    expect(panel()).toBeNull();

    await act(async () => {
      latest().accept();
      latest().receive({ type: 'ready' });
    });
    // Connected, with no call to show, it stays out of the way
    expect(started.connection.state().state).toBe('connected');
    expect(panel()).toBeNull();

    await act(async () => latest().receive({ type: 'call', id: 'c1', name: 'save_dagboard', arguments: { dagboard_json: '{}' }, confirm: true, readOnly: false }));
    await settle();
    expect(panel()!.textContent).toContain('AI app connected');
    expect(panel()!.textContent).toContain('Save a dagboard');
    expect(run).not.toHaveBeenCalled();
    // A call that waits for the user can't be closed, and shows above a dialog, at Mantine's popover level
    expect(panel()!.querySelector('[aria-label="Close"]')).toBeNull();
    const level = () => panel()!.closest<HTMLElement>('.mantine-Affix-root')!.style.getPropertyValue('--affix-z-index');
    expect(level()).toBe('300');
    await act(async () => button('Save it')!.click());
    await settle();
    expect(run).toHaveBeenCalledWith('save_dagboard', { dagboard_json: '{}' }, { signal: expect.any(AbortSignal) });
    expect(latest().sent.at(-1)).toEqual({ type: 'result', id: 'c1', text: 'save_dagboard output', isError: false });
    expect(changed).toHaveBeenCalledTimes(1);

    // A read changes nothing to read again
    await act(async () => latest().receive({ type: 'call', id: 'c2', name: 'list_dagboards', arguments: {}, confirm: false, readOnly: true }));
    await settle();
    expect(latest().sent.at(-1)).toEqual({ type: 'result', id: 'c2', text: 'list_dagboards output', isError: false });
    expect(changed).toHaveBeenCalledTimes(1);
    // Answered, it goes back to the level of the app's other overlays, under a dialog
    expect(level()).toBe('200');

    // Close hides it until the next call
    await act(async () => panel()!.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
    expect(panel()).toBeNull();
    await act(async () => latest().receive({ type: 'call', id: 'c3', name: 'list_dagboards', arguments: {}, confirm: false, readOnly: true }));
    await settle();
    expect(panel()!.textContent).toContain('AI app connected');

    await act(async () => button('Disconnect')!.click());
    expect(settings.read().on).toBe(false);
    expect(panel()).toBeNull();
    started.connection.close();
  });

  it("folds its calls under its header a while after they're done, unless the pointer is over it, shows them again on the next call or the chevron, and shows above edit mode's + and beside the assistant", async () => {
    const settings = localAiStore(memoryStorage());
    settings.set({ on: true, token: 't' });
    const run = vi.fn(async (name: string) => ({ output: `${name} output`, isError: false }));
    const started = startLocalAi({ operations: { run }, navigate: vi.fn(), changed: vi.fn(), settings, open: fakeOpen(sockets) });
    await draw(started);
    await act(async () => {
      latest().accept();
      latest().receive({ type: 'ready' });
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const tick = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
    try {
      await act(async () => latest().receive({ type: 'call', id: 'c1', name: 'list_dagboards', arguments: {}, confirm: false, readOnly: true }));
      await tick(0);
      expect(panel()!.textContent).toContain('AI app connected');
      // Above the controls floating at the page's corner, such as edit mode's +, and beside the docked assistant
      const position = panel()!.closest<HTMLElement>('.mantine-Affix-root')!.style;
      expect(position.getPropertyValue('--affix-bottom')).toBe('max(var(--mantine-spacing-md), var(--mq-corner-controls-clearance, 0px))');
      expect(position.getPropertyValue('--affix-right')).toBe('calc(var(--mantine-spacing-md) + var(--app-shell-aside-offset, 0px))');

      await tick(SHOWN_AFTER_CALLS - 100);
      expect(callLines()).toBe(1);
      await tick(100);
      // Folded, the header stays, with the chevron that shows the calls again
      expect(panel()!.textContent).toContain('AI app connected');
      expect(callLines()).toBe(0);
      await act(async () => panel()!.querySelector<HTMLButtonElement>('[aria-label="Show the calls"]')!.click());
      expect(callLines()).toBe(1);
      await tick(SHOWN_AFTER_CALLS);
      expect(callLines()).toBe(0);

      // The next call shows them again, and they stay while the pointer is over the panel
      await act(async () => latest().receive({ type: 'call', id: 'c2', name: 'list_dagboards', arguments: {}, confirm: false, readOnly: true }));
      await tick(0);
      expect(callLines()).toBe(2);
      await act(async () => panel()!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body })));
      await tick(SHOWN_AFTER_CALLS * 2);
      expect(callLines()).toBe(2);
      await act(async () => panel()!.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })));
      await tick(SHOWN_AFTER_CALLS);
      expect(callLines()).toBe(0);
      expect(panel()).not.toBeNull();

      // A call that waits for the user stays until it's answered
      await act(async () => latest().receive({ type: 'call', id: 'c3', name: 'save_dagboard', arguments: { dagboard_json: '{}' }, confirm: true, readOnly: false }));
      await tick(SHOWN_AFTER_CALLS * 2);
      expect(panel()!.textContent).toContain('Save a dagboard');
    } finally {
      vi.useRealTimers();
      started.connection.close();
    }
  });

  it("leads the assistant's panel with a connected AI app in Set up AI's place, with Set up AI one click away", async () => {
    const settings = localAiStore(memoryStorage());
    settings.set({ on: true, token: 't' });
    const started = startLocalAi({ operations: { run: vi.fn() }, navigate: vi.fn(), changed: vi.fn(), settings, open: fakeOpen(sockets) });
    const card = () => document.querySelector('[data-testid="ai-app-connected-card"]');
    await act(async () =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <AssistantSetup />
          </MantineEmotionProvider>
        </MantineProvider>,
      ),
    );
    expect(container.textContent).toContain('The assistant needs AI credits or an own key to answer.');
    expect(card()).toBeNull();

    await act(async () => {
      latest().accept();
      latest().receive({ type: 'ready' });
    });
    expect(card()!.textContent).toContain('AI app connected');
    expect(card()!.textContent).toContain('Ask your AI app: it works on this workspace, and changes wait for your confirmation here.');
    expect([...card()!.querySelectorAll('button')].map((it) => it.textContent)).toEqual(['Set up AI here too']);
    expect(container.textContent).not.toContain('The assistant needs AI credits or an own key to answer.');

    await act(async () => settings.set({ on: false }));
    expect(card()).toBeNull();
    expect(container.textContent).toContain('The assistant needs AI credits or an own key to answer.');
    started.connection.close();
  });
});
