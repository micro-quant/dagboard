// @vitest-environment jsdom
// The Set up AI dialog, in a build without AI credits: the same ways to use AI as Settings → AI,
// opening on the same one, and at the AI built into dagboard.ai, the own key alone, the
// provider and model lists from the contracts, a saved model the list lacks, saving and removing the
// key, and its two buttons; the conversion, which is the dialog until an AI is set up; and Settings
// → AI, which the Settings menu opens, with its status and the same form, which saves in place,
// its two parts in tabs, one at a time, which its parts' ids and the sections'
// earlier names open at. managed-ai.test.tsx has the credits.
import { act } from 'react';
import { AI_SOURCE_PART, openLinkAiDialog } from '@microquant/app-shell/link-ai.tsx';
import { AI_PROVIDERS, DEFAULT_SPEND_LIMIT } from '@microquant/contracts/assistant';
import { openSettings as openSettingsAt } from '@microquant/ui-core/core/user-settings/openSettings.ts';
import { describe, expect, it, vi } from 'vitest';
import { AI_APPS_PART, AI_PART_KEY, AI_WEB_PART } from '../src/ai-settings.tsx';
import { blurWhenDisabled, click, eventually, find, openApp, openSettingsFromSidebar, pickAiWay, pickBuiltInAi, press, typeInto, type OpenApp } from './app.tsx';

const KEY = 'sk-ant-api03-link-ai-test-key-0123456789';
// Where backend-worker keeps it
const STORED = 'microquant.assistant.key';

/** The open dialogs, the last on top. */
const dialogs = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];

/** The Set up AI dialog, once it shows, whichever way it shows. */
async function setupDialog(): Promise<HTMLElement> {
  return eventually(() => {
    const dialog = dialogs().find(
      (it) => it.querySelector('[data-testid="ai-setup-way"], form input[type="password"]') && !it.querySelector('[data-testid="settings-section"]'),
    );
    expect(dialog, 'the Set up AI dialog').toBeDefined();
    return dialog!;
  });
}

/** The Set up AI dialog, at the AI built into dagboard.ai, once it shows the key's field. */
async function linkAiDialog(): Promise<HTMLElement> {
  return pickBuiltInAi(await setupDialog());
}

/** The ways that the Set up AI dialog offers, by their parts' ids, and the one it shows. */
function dialogWays(dialog: HTMLElement): { ways: (string | undefined)[]; shown: string | undefined } {
  return {
    ways: [...dialog.querySelectorAll<HTMLElement>('[role="radiogroup"] [data-way]')].map((it) => it.dataset.way),
    shown: dialog.querySelector<HTMLElement>('[data-testid="ai-setup-way"]')?.dataset.shownWay,
  };
}

/** Opens the app at its home page, once it shows and the AI's status is read, which the sidebar's Set up AI waits for. */
async function openHome(): Promise<OpenApp> {
  const app = await openApp('/~');
  await find('h1', 'Build intelligible apps by assembling code bricks.');
  await find('[data-testid="sidebar"] button', 'Set up AINot set up');
  return app;
}

/** Opens Settings at AI from the sidebar's gear, at the AI built into dagboard.ai, once it shows what's in use. */
async function openSettings(): Promise<HTMLElement> {
  await openSettingsFromSidebar('ai');
  await find('[data-testid="settings-section"] h4', 'AI');
  await pickAiWay(AI_SOURCE_PART);
  return eventually(() => {
    const part = document.querySelector<HTMLElement>('#settings-part-dagboard-to-ai');
    expect(part?.querySelector('form button')).toBeTruthy();
    return part!;
  });
}

/** Opens the app at its home page, then the dialog, as the sidebar's Link AI does, linked or not. */
async function openDialog(): Promise<{ app: OpenApp; dialog: HTMLElement }> {
  const app = await openApp('/~');
  await find('h1', 'Build intelligible apps by assembling code bricks.');
  act(() => openLinkAiDialog());
  return { app, dialog: await linkAiDialog() };
}

/** The ids of Settings → AI's parts that show. */
const shownParts = () => [...document.querySelectorAll('section[id^="settings-part-"]')].map((it) => it.id);

/** The titles of the open dialogs, the last on top. */
const dialogTitles = () => dialogs().map((it) => it.querySelector('.mantine-Modal-title')?.textContent);

const within = (dialog: HTMLElement) => ({
  field: (label: string) => {
    const element = [...dialog.querySelectorAll('label')].find((it) => it.textContent === label);
    return dialog.querySelector<HTMLInputElement>(`#${element!.htmlFor}`)!;
  },
  button: (text: string) => [...dialog.querySelectorAll('button')].find((it) => it.textContent === text),
});

/**
 * The options of a select, once it's open. It's clicked again while it's closed: the dialog's focus
 * trap may take the focus after the click, on a busy machine, which closes it.
 */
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

describe('the Set up AI dialog', () => {
  it("has the key's fields alone, with no radio, in a build without AI credits, and no MCP placeholder", async () => {
    const { dialog } = await openDialog();
    expect(dialog.querySelector('.mantine-Modal-title')?.textContent).toBe('Set up AI');

    const builtIn = dialog.querySelector<HTMLElement>('[data-testid="ai-setup-way"]')!;
    expect(within(builtIn).field('Anthropic API key')).toBeDefined();
    expect(builtIn.querySelector('[role="radiogroup"]')).toBeNull();
    expect(builtIn.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    expect(builtIn.textContent).not.toContain('AI key');
    expect(builtIn.textContent).not.toContain('AI credits');
    expect(builtIn.textContent).not.toContain('MCP');
  });

  it('offers the same ways as Settings → AI, opening on Claude on the web, recommended, whose next step it says, with the flow\'s other button', async () => {
    await openHome();
    const onDismiss = vi.fn();
    act(() => openLinkAiDialog({ action: 'Start building', dismiss: 'Explore samples first', onDismiss }));
    const dialog = await setupDialog();
    await eventually(() => expect(dialogWays(dialog)).toEqual({ ways: [AI_WEB_PART, AI_APPS_PART, AI_SOURCE_PART], shown: AI_WEB_PART }));
    expect(dialog.textContent).toContain('Pick one way. You can switch at any time.');
    expect(dialog.querySelector('[data-testid="ai-way-recommended"]')?.closest<HTMLElement>('[data-way]')?.dataset.way).toBe(AI_WEB_PART);
    // The hosted relay's settings, as Settings shows them, then what to do next
    await find('[data-testid="ai-setup-way"] [data-testid="remote-ai"]');
    expect(dialog.textContent).toContain('Then ask your AI app for a dagboard');
    expect(within(dialog).button('Start building')).toBeUndefined();

    // The AI app on this computer, in its place, with the MCP server's command
    await click(dialog.querySelector(`[data-way="${AI_APPS_PART}"]`)!);
    await eventually(() => expect(dialog.querySelector('[data-testid="local-ai"]')?.textContent).toContain('npx -y @micro-quant/mcp'));
    // The pick is Settings → AI's too
    expect(localStorage.getItem(AI_PART_KEY)).toBe(JSON.stringify(AI_APPS_PART));

    await click(within(dialog).button('Explore samples first')!);
    await eventually(() => expect(dialog.isConnected).toBe(false));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('opens on the way picked last in Settings → AI', async () => {
    localStorage.setItem(AI_PART_KEY, JSON.stringify(AI_SOURCE_PART));
    await openHome();
    act(() => openLinkAiDialog());
    const dialog = await setupDialog();
    await eventually(() => expect(dialogWays(dialog).shown).toBe(AI_SOURCE_PART));
    await eventually(() => expect(within(dialog).field('Anthropic API key')).toBeDefined());
  });

  it('opens at the AI built into dagboard.ai when it\'s opened with a provider, as from the dagboard.ai site', async () => {
    await openHome();
    act(() => openLinkAiDialog({ vendor: 'openai' }));
    const dialog = await setupDialog();
    await eventually(() => expect(dialogWays(dialog).shown).toBe(AI_SOURCE_PART));
  });

  it("lists the contracts' providers and models, the default chosen, with the provider's console and privacy lines", async () => {
    const { dialog } = await openDialog();
    const { field } = within(dialog);

    expect(field('Provider').value).toBe('Anthropic');
    expect((await optionsOf(field('Provider'))).map((it) => it.textContent)).toEqual(['Anthropic', 'OpenAI', 'Google Gemini', 'xAI Grok']);
    expect(field('Model').value).toBe('Claude Opus 5.5');
    expect((await optionsOf(field('Model'))).map((it) => it.textContent)).toEqual(
      AI_PROVIDERS.anthropic.models.map(({ label }) => label),
    );

    const console = [...dialog.querySelectorAll('a')].find((it) => it.textContent?.includes('Get a key'))!;
    expect(console.textContent).toBe('Get a key from Anthropic');
    expect(console.href).toBe(AI_PROVIDERS.anthropic.console);
    expect(console.target).toBe('_blank');
    expect(console.rel).toContain('noopener');
    expect(field('Anthropic API key').placeholder).toBe('sk-ant-…');
    expect(dialog.textContent).toContain('The key stays in this browser. Your prompts and data go only to Anthropic.');
    // How the key is stored, a click away
    const kept = within(dialog).button('How the key is stored')!;
    expect(kept.getAttribute('aria-expanded')).toBe('false');
    expect(dialog.textContent).not.toContain('can read the key');
    await click(kept);
    expect(kept.getAttribute('aria-expanded')).toBe('true');
    expect(dialog.textContent).toContain('Any script on this page, browser extensions included, can read the key.');
  });

  it('saves the key and the model picked, and closes', async () => {
    const { app, dialog } = await openDialog();
    const { field, button } = within(dialog);
    // Nothing to save without a key
    expect(button('Save')!.disabled).toBe(true);

    const sonnet = (await optionsOf(field('Model'))).find((it) => it.textContent === 'Claude Sonnet 5.5')!;
    await click(sonnet);
    await eventually(() => expect(field('Model').value).toBe('Claude Sonnet 5.5'));
    await typeInto(field('Anthropic API key'), KEY);
    await click(button('Save')!);

    await eventually(() => expect(dialog.isConnected).toBe(false));
    await expect(app.backend.assistantKey!.status()).resolves.toEqual({
      vendor: 'anthropic', model: 'claude-sonnet-5-5', set: true, remember: true, spendLimit: DEFAULT_SPEND_LIMIT,
    });
    expect(localStorage.getItem(STORED)).toBe(KEY);
  });

  it('saves the spend limit of a conversion, in dollars, with the default to start', async () => {
    const { app, dialog } = await openDialog();
    const { field, button } = within(dialog);
    const limit = field('Spend limit per conversion');
    expect(limit.value).toBe(String(DEFAULT_SPEND_LIMIT));
    await act(async () => limit.focus());
    await typeInto(limit, '7.5');
    await typeInto(field('Anthropic API key'), KEY);
    await click(button('Save')!);

    await eventually(() => expect(dialog.isConnected).toBe(false));
    await expect(app.backend.assistantKey!.status()).resolves.toMatchObject({ set: true, spendLimit: 7.5 });
  });

  it("asks for another provider's own key, with its models, console and prefix and no Remove key, and saves it in place of the one set", async () => {
    sessionStorage.setItem(STORED, KEY);
    localStorage.setItem(STORED, KEY);
    const { app, dialog } = await openDialog();
    const { field, button } = within(dialog);
    await eventually(() => expect(field('Anthropic API key').placeholder).toContain('Key set'));
    expect(button('Remove key')).toBeDefined();

    const openai = (await optionsOf(field('Provider'))).find((it) => it.textContent === 'OpenAI')!;
    await click(openai);
    await eventually(() => expect(field('Provider').value).toBe('OpenAI'));
    expect(field('Model').value).toBe('GPT-5.5');
    expect((await optionsOf(field('Model'))).map((it) => it.textContent)).toEqual(AI_PROVIDERS.openai.models.map(({ label }) => label));
    // The key set is Anthropic's, so OpenAI's is needed
    expect(field('OpenAI API key').placeholder).toBe('sk-…');
    expect(button('Save')!.disabled).toBe(true);
    // Remove key would remove Anthropic's, so it shows under Anthropic alone
    expect(button('Remove key')).toBeUndefined();
    const console = [...dialog.querySelectorAll('a')].find((it) => it.textContent?.includes('Get a key'))!;
    expect(console.textContent).toBe('Get a key from OpenAI');
    expect(console.href).toBe(AI_PROVIDERS.openai.console);
    expect(dialog.textContent).toContain('Your prompts and data go only to OpenAI.');

    const OPENAI_KEY = 'sk-proj-link-ai-test-key';
    await typeInto(field('OpenAI API key'), OPENAI_KEY);
    await click(button('Save')!);
    await eventually(() => expect(dialog.isConnected).toBe(false));
    await expect(app.backend.assistantKey!.status()).resolves.toEqual({ vendor: 'openai', model: 'gpt-5.5', set: true, remember: true, spendLimit: DEFAULT_SPEND_LIMIT });
    expect([sessionStorage.getItem(STORED), localStorage.getItem(STORED)]).toEqual([OPENAI_KEY, OPENAI_KEY]);
  });

  it('shows a saved model that the list lacks by its id, and keeps it', async () => {
    sessionStorage.setItem(STORED, KEY);
    localStorage.setItem('microquant.assistant.settings', JSON.stringify({ vendor: 'anthropic', model: 'claude-opus-4-8', remember: true }));
    const { app, dialog } = await openDialog();
    const { field, button } = within(dialog);

    await eventually(() => expect(field('Model').value).toBe('claude-opus-4-8'));
    expect((await optionsOf(field('Model'))).map((it) => it.textContent)).toEqual([
      ...AI_PROVIDERS.anthropic.models.map(({ label }) => label), 'claude-opus-4-8',
    ]);
    // A key is set, so Save saves the rest without a new one
    expect(field('Anthropic API key').value).toBe('');
    expect(field('Anthropic API key').placeholder).toContain('Key set');
    expect(document.documentElement.innerHTML).not.toContain(KEY);
    await click(button('Save')!);
    await eventually(() => expect(dialog.isConnected).toBe(false));
    await expect(app.backend.assistantKey!.status()).resolves.toMatchObject({ model: 'claude-opus-4-8', set: true });
  });

  it('removes the key, and stays open for another', async () => {
    sessionStorage.setItem(STORED, KEY);
    localStorage.setItem(STORED, KEY);
    const { dialog } = await openDialog();
    const { field, button } = within(dialog);

    await click(button('Remove key')!);
    await find('[role="status"]', 'Key removed.');
    await eventually(() => expect(sessionStorage.getItem(STORED)).toBeNull());
    expect(localStorage.getItem(STORED)).toBeNull();
    expect(dialog.isConnected).toBe(true);
    await eventually(() => expect(field('Anthropic API key').placeholder).toBe('sk-ant-…'));
    expect(button('Remove key')).toBeUndefined();
    expect(button('Save')!.disabled).toBe(true);
  });

  it('says what went wrong', async () => {
    const { app, dialog } = await openDialog();
    vi.spyOn(app.backend.assistantKey!, 'set').mockRejectedValue(new Error('No storage'));
    const { field, button } = within(dialog);

    await typeInto(field('Anthropic API key'), KEY);
    await click(button('Save')!);
    expect((await find('[role="alert"]')).textContent).toBe('Something went wrong. Try again.');
    expect(dialog.isConnected).toBe(true);
  });

  it('gives Save, and the key field that Enter saved from, back the focus that the browser took from them where saving fails', async () => {
    const { app, dialog } = await openDialog();
    let fail = () => {};
    vi.spyOn(app.backend.assistantKey!, 'set').mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          fail = () => reject(new Error('No storage'));
        }),
    );
    const { field, button } = within(dialog);
    await typeInto(field('Anthropic API key'), KEY);
    const blurred = blurWhenDisabled();

    const save = button('Save')!;
    await press(save);
    await eventually(() => expect(blurred()).toBe(1));
    await act(async () => fail());
    await find('[role="alert"]', 'Something went wrong. Try again.');
    await eventually(() => expect(document.activeElement).toBe(save));

    // Enter in the key's field submits the form, which disables the field while it saves
    const key = field('Anthropic API key');
    act(() => key.focus());
    await act(async () => key.form!.requestSubmit());
    await eventually(() => expect(blurred()).toBe(2));
    await act(async () => fail());
    await find('[role="alert"]', 'Something went wrong. Try again.');
    await eventually(() => expect(document.activeElement).toBe(key));
  });

  it("takes its buttons' labels, as Go opens it, and the other one closes it", async () => {
    await openHome();
    const onDismiss = vi.fn();
    act(() => openLinkAiDialog({ action: 'Start building', dismiss: 'Explore samples first', onDismiss }));
    const dialog = await linkAiDialog();
    const { button } = within(dialog);

    expect(button('Start building')).toBeDefined();
    await click(button('Explore samples first')!);
    await eventually(() => expect(dialog.isConnected).toBe(false));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

});

describe('the conversion with no AI set up', () => {
  it('is the Set up AI dialog, whose Continue sets one up and goes on to the conversion, in one dialog', async () => {
    await openHome();
    // The welcome's chip, which opens the conversion
    await click(await find('button', 'Upgrade a notebook'));
    const dialog = await linkAiDialog();
    expect(dialogTitles()).toEqual(['Set up AI']);
    expect(dialog.querySelector('input[type="file"]')).toBeNull();
    const { field, button } = within(dialog);
    expect(button('Not now')).toBeDefined();

    await typeInto(field('Anthropic API key'), KEY);
    await click(button('Continue')!);
    await eventually(() => expect(dialog.querySelector('input[type="file"]')).not.toBeNull());
    expect(dialogTitles()).toEqual(['Convert a notebook or code']);
    expect(dialog.querySelector('input[type="password"]')).toBeNull();
    expect(localStorage.getItem(STORED)).toBe(KEY);
  });

  it('closes from Not now, and opens nothing else', async () => {
    await openHome();
    await click(await find('button', 'Port a Python app'));
    const dialog = await linkAiDialog();
    await click(within(dialog).button('Not now')!);
    await eventually(() => expect(dialogs()).toEqual([]));
    expect(sessionStorage.getItem(STORED)).toBeNull();
  });
});

describe('Settings → AI', () => {
  it("holds the dialog's form, which saves a key in place, saves a change and removes it, opening no other dialog", async () => {
    await openHome();
    const status = () => document.querySelector('[data-section="ai"]')?.textContent;
    const part = await openSettings();
    const { field, button } = within(part);
    const inUse = () => part.querySelector('[data-testid="ai-in-use"]')?.textContent;
    expect(inUse()).toBe('In use: Not set up');
    expect(status()).toContain('Not set up');

    // The dialog's form: the key's fields with no radio, Provider, the key's field, Remember, the console and what goes where, and Model
    expect(part.querySelector('input[type="radio"]')).toBeNull();
    expect(field('Provider').value).toBe('Anthropic');
    expect(field('Model').value).toBe('Claude Opus 5.5');
    expect(field('Remember on this device').checked).toBe(true);
    expect([...part.querySelectorAll('a')].map((it) => it.textContent)).toContain('Get a key from Anthropic');
    expect(part.textContent).toContain('Your prompts and data go only to Anthropic');
    // One button, besides the key note's toggle, and nothing to remove yet
    expect([...part.querySelectorAll('form button')].map((it) => it.textContent)).toEqual(['How the key is stored', 'Save']);
    expect(button('Save')!.disabled).toBe(true);

    await typeInto(field('Anthropic API key'), KEY);
    await click(button('Save')!);
    await find('[data-testid="settings-section"] [role="status"]', 'Saved.');
    await eventually(() => expect(inUse()).toBe('In use: Claude Opus 5.5 · Own key'));
    expect(status()).toContain('Claude Opus 5.5 · Own key');
    expect(dialogTitles()).toEqual(['Settings']);
    expect(localStorage.getItem(STORED)).toBe(KEY);
    // The key is never shown back
    expect(field('Anthropic API key').value).toBe('');
    expect(field('Anthropic API key').placeholder).toContain('Key set');
    expect(document.documentElement.innerHTML).not.toContain(KEY);

    const sonnet = (await optionsOf(field('Model'))).find((it) => it.textContent === 'Claude Sonnet 5.5')!;
    await click(sonnet);
    await click(button('Save')!);
    await find('[data-testid="settings-section"] [role="status"]', 'Saved.');
    await eventually(() => expect(status()).toContain('Claude Sonnet 5.5 · Own key'));
    expect(dialogTitles()).toEqual(['Settings']);

    await click(button('Remove key')!);
    await find('[data-testid="settings-section"] [role="status"]', 'Key removed.');
    await eventually(() => expect(inUse()).toBe('In use: Not set up'));
    expect(status()).toContain('Not set up');
    expect(button('Save')!.disabled).toBe(true);
    expect(button('Remove key')).toBeUndefined();
    expect(sessionStorage.getItem(STORED)).toBeNull();
    expect(localStorage.getItem(STORED)).toBeNull();
    expect(dialogTitles()).toEqual(['Settings']);

    // Closing Settings leaves no dialog, once its transitions end
    await click(await find('.mantine-Modal-close'));
    await eventually(() => expect(dialogs()).toEqual([]));
  });

  it("says Saved. and Key removed. in a status region that's in the form before each change, so that screen readers read them", async () => {
    await openHome();
    const part = await openSettings();
    const { field, button } = within(part);
    const region = part.querySelector<HTMLElement>('[data-testid="ai-outcome"]')!;
    expect(region.getAttribute('role')).toBe('status');
    expect(region.textContent).toBe('');

    await typeInto(field('Anthropic API key'), KEY);
    await click(button('Save')!);
    await eventually(() => expect(region.textContent).toBe('Saved.'));
    expect(region.isConnected).toBe(true);

    await click(button('Remove key')!);
    await eventually(() => expect(region.textContent).toBe('Key removed.'));
    expect(region.isConnected).toBe(true);
  });

  it('offers one way at a time, Claude on the web first and recommended, then the one picked last, with no hosted connector in a build without accounts', async () => {
    await openHome();
    await openSettingsFromSidebar('ai');
    const ways = await eventually(() => {
      const found = [...document.querySelectorAll<HTMLElement>('[data-testid="settings-section"] [data-way]')];
      expect(found).toHaveLength(3);
      return found;
    });
    expect(ways.map((it) => it.dataset.way)).toEqual([AI_WEB_PART, AI_APPS_PART, AI_SOURCE_PART]);
    expect(ways[0]!.textContent).toContain('Claude on the web or phone');
    expect(ways[0]!.querySelector('[data-testid="ai-way-recommended"]')?.textContent).toBe('Recommended');
    expect(ways.slice(1).some((it) => it.querySelector('[data-testid="ai-way-recommended"]') !== null)).toBe(false);
    // A choice of one, in a radio group that says so
    expect(document.querySelector('[data-testid="settings-section"] [role="radiogroup"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="settings-section"]')!.textContent).toContain('Pick one way. You can switch at any time.');
    // With no AI set up, the recommended way, alone
    await eventually(() => expect(shownParts()).toEqual([`settings-part-${AI_WEB_PART}`]));
    expect(ways[0]!.getAttribute('aria-checked')).toBe('true');
    await find('[data-testid="remote-ai"]');

    // The AI apps on this computer, in its place
    await click(ways[1]!);
    await eventually(() => expect(shownParts()).toEqual(['settings-part-ai-to-dagboard']));
    // Its settings load as it shows
    await eventually(() => expect(document.querySelector('[data-testid="local-ai"]')?.textContent).toContain('npx -y @micro-quant/mcp'));
    expect(document.querySelector('[data-testid="hosted-connector"]')).toBeNull();
    expect(localStorage.getItem(AI_PART_KEY)).toBe(JSON.stringify(AI_APPS_PART));
    // The two sections it replaced are gone
    expect(document.querySelector('[data-section="link-ai"]')).toBeNull();
    expect(document.querySelector('[data-section="ai-clients"]')).toBeNull();

    // Opened again, at the way picked last
    await click(await find('.mantine-Modal-close'));
    await eventually(() => expect(dialogs()).toEqual([]));
    await openSettingsFromSidebar('ai');
    await eventually(() => expect(shownParts()).toEqual(['settings-part-ai-to-dagboard']));
  });

  it("opens from the sidebar's Set up AI on the way it opens on by itself, as the Set up AI dialog does", async () => {
    await openHome();
    await click(await find('[data-testid="sidebar"] button', 'Set up AINot set up'));
    await find('[data-testid="settings-section"] h4', 'AI');
    await eventually(() => expect(shownParts()).toEqual([`settings-part-${AI_WEB_PART}`]));
  });

  it('opens at the AI built into dagboard.ai when an AI key is the one in use', async () => {
    localStorage.setItem(STORED, KEY);
    await openApp('/~');
    await openSettingsFromSidebar('ai');
    await eventually(() => expect(shownParts()).toEqual(['settings-part-dagboard-to-ai']));
  });

  it.each([
    ['link-ai', 'settings-part-dagboard-to-ai'],
    ['ai-clients', 'settings-part-ai-to-dagboard'],
    [AI_SOURCE_PART, 'settings-part-dagboard-to-ai'],
    [AI_APPS_PART, 'settings-part-ai-to-dagboard'],
    [AI_WEB_PART, `settings-part-${AI_WEB_PART}`],
  ])("opens at its part's tab from the id %s, whichever tab was picked last", async (id, part) => {
    // The other tab, picked last
    localStorage.setItem(AI_PART_KEY, JSON.stringify(part.endsWith(AI_APPS_PART) ? AI_SOURCE_PART : AI_APPS_PART));
    await openHome();
    // jsdom has no scrolling
    const scrolled = vi.fn();
    const { scrollIntoView } = Element.prototype;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled(this.id);
    };
    try {
      act(() => openSettingsAt(id));
      await find('[data-testid="settings-section"] h4', 'AI');
      await eventually(() => expect(shownParts()).toEqual([part]));
      await eventually(() => expect(scrolled).toHaveBeenCalledWith(part));
    } finally {
      Element.prototype.scrollIntoView = scrollIntoView;
    }
  });
});
