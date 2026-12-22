// @vitest-environment jsdom
// The first run and the AI key: the welcome on an empty workspace, with the prompt and
// the first steps, and the dagboards once it has one; and the key set in Settings → AI,
// which the assistant's panel opens, remembered, changed and removed, with the
// panel waiting for it.
import { AI_SOURCE_PART } from '@microquant/app-shell/link-ai.tsx';
import { click, closeApp, eventually, find, openApp, openSettingsFromSidebar, pickAiWay, typeInto, type OpenApp } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { describe, expect, it } from 'vitest';

const KEY = 'sk-ant-api03-app-test-key-0123456789';
// Where backend-worker keeps it
const STORED = 'microquant.assistant.key';
const HEADLINE = 'Build intelligible apps by assembling code bricks.';

const hrefOf = (element: Element) => element.getAttribute('href')?.split('?')[0];

/** Saves a dagboard to the workspace's private bucket. */
const savePrices = (app: OpenApp) =>
  app.backend.dagboardRepository.put(
    { org: '_root', bucket: '_private', id: 'prices' },
    settingsAndLayouts as unknown as DagboardJson,
    { singleValue: { description: 'Prices' } },
  );

/**
 * Opens the assistant's panel from a dagboard's toolbar, which has the header's assistant since the
 * sidebar takes the header's place.
 */
async function openAssistant(app: OpenApp) {
  await savePrices(app);
  await openApp('/dagboards/prices');
  await click(await find('[aria-label="Open AI assistant"]'));
}

describe('the home page', () => {
  it('welcomes a new user with the prompt and the first steps, and shows the dagboards once there is one', async () => {
    const app = await openApp('/~');
    await find('h1', HEADLINE);
    expect(app.text()).toContain('Turn a notebook, script or spreadsheet into a data app that runs in your browser.');
    await find('[data-prompt="large"]');
    // The welcome's, not the sidebar's
    expect(hrefOf(await find('main a', 'DIY from scratch'))).toBe('/dagboards/_new');
    await find('h2', 'New here?');
    // These buttons are the sidebar's, the prompt's + and Link AI, not the welcome's
    for (const gone of ['New Logic Brick', 'Import a bundle', 'Convert a notebook or code', 'Set up the assistant']) {
      expect(app.text()).not.toContain(gone);
    }

    await savePrices(app);
    closeApp();

    const reopened = await openApp('/~');
    expect(hrefOf(await find('.dashboard-card'))).toBe('/dagboards/prices');
    await find('[data-prompt="line"]');
    expect(reopened.text()).not.toContain('New here?');
    // Titled Home, not the welcome's question
    expect((await find('h1')).textContent).toBe('Home');
  });
});

describe('the AI key', () => {
  const panelInput = () => document.querySelector('input[aria-label="Ask the assistant"]');
  const PART = '#settings-part-dagboard-to-ai';
  const keyField = () => find<HTMLInputElement>(`${PART} input[type="password"]`);
  const rememberBox = () => find<HTMLInputElement>(`${PART} input[type="checkbox"]`);

  it("is asked for in the assistant's panel, whose card opens Settings → AI, and which takes questions once an AI is set up", async () => {
    await openAssistant(await openApp('/~'));
    await find('aside h3', 'Set up AI');
    expect(panelInput()).toBeNull();
    await click(await find('aside button', 'Set up AI'));
    const part = await find(PART);
    await find('[data-testid="settings-section"] h4', 'AI');
    // The threat model, a click away
    await click(await find(`${PART} button`, 'How the key is stored'));
    await eventually(() => expect(part.textContent).toContain('can read the key'));

    // Remember is on by default, so the key is kept on the device too
    expect((await rememberBox()).checked).toBe(true);
    await typeInto(await keyField(), KEY);
    await click(await find(`${PART} button`, 'Save'));
    await find(`${PART} [role="status"]`, 'Saved.');
    await click(await find('.mantine-Modal-close'));
    await eventually(() => expect(panelInput()).not.toBeNull());
    await eventually(() => expect(document.querySelector('input[type="password"]')).toBeNull());
    expect(sessionStorage.getItem(STORED)).toBe(KEY);
    expect(localStorage.getItem(STORED)).toBe(KEY);
  });

  it("is changed and removed in Settings → AI, and never shown back", async () => {
    sessionStorage.setItem(STORED, KEY);
    localStorage.setItem(STORED, KEY);
    const app = await openApp('/~');
    const status = () => document.querySelector('[data-section="ai"]')?.textContent;
    // The Settings dialog, at AI, which holds the form
    await openSettingsFromSidebar('ai');
    await pickAiWay(AI_SOURCE_PART);
    await find('[data-testid="settings-section"] h4', 'AI');
    await eventually(() => expect(status()).toContain('Claude Opus 5.5 · Own key'));
    expect((await keyField()).value).toBe('');
    expect((await keyField()).placeholder).toContain('Key set');
    expect(document.documentElement.innerHTML).not.toContain(KEY);

    // Remember off: the key stays for this session only
    await click(await rememberBox());
    await click(await find(`${PART} button`, 'Save'));
    await eventually(() => expect(localStorage.getItem(STORED)).toBeNull());
    expect(sessionStorage.getItem(STORED)).toBe(KEY);
    await find('[role="status"]', 'Saved.');

    await click(await find(`${PART} button`, 'Remove key'));
    await find('[role="status"]', 'Key removed.');
    await eventually(() => expect(sessionStorage.getItem(STORED)).toBeNull());
    expect(localStorage.getItem(STORED)).toBeNull();
    await eventually(async () => expect((await keyField()).placeholder).toBe('sk-ant-…'));
    await eventually(() => expect(status()).toContain('Not set up'));
    expect((await find<HTMLButtonElement>(`${PART} button`, 'Save')).disabled).toBe(true);

    // The assistant's panel asks for an AI again
    await click(await find('.mantine-Modal-close'));
    await eventually(() => expect(document.querySelector('[data-testid="settings-section"]')).toBeNull());
    await openAssistant(app);
    await find('aside h3', 'Set up AI');
    expect(panelInput()).toBeNull();
  });
});
