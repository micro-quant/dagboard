// @vitest-environment jsdom
// The prompt: large on the welcome and one line above the dagboards' list, Enter
// sends and Shift+Enter doesn't, and Go opens a new dagboard with the assistant's panel asking the
// question, which opens the dagboard it saves with the panel still open. With no AI linked, Go opens
// the draft all the same, with the question waiting in the panel, then Set up AI over it:
// Start building links one, which starts the build, and Explore samples first opens the
// gallery, the site's page, in a tab of its own, while the question waits in the panel and
// the prompt keeps its text. Files from the + or
// a drop show as chips, with why the conversion wouldn't take them, and Go converts them in the
// panel, whose Review and import opens the conversion's review, a CSV file alone too.
// A GitHub repo's URL, pasted or dropped alone, shows as a chip too, and converts the repo,
// whose review names it.
import { act, forwardRef, useImperativeHandle, type PropsWithChildren } from 'react';
import { usePromptText } from '@microquant/app-shell/Prompt.tsx';
import { click, eventually, find, openApp, typeInto as typeIntoInput } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { drawerShown, isWide, useRightDrawer } from '@microquant/ui-core/core/layouts/main-layout/drawers/drawer-store.ts';
import { navigated } from '@microquant/ui-core/core/router-testing.ts';
import { describe, expect, it, vi } from 'vitest';
import type { BundleImport, BundlePreview, CodeImport, CodeImportResult } from '@microquant/api-core';
import useOverlayStore from '@microquant/ui-core/core/hooks/useOverlayStore.ts';
import { aiDisclosure } from '@microquant/ui-core/core/ai-assistant/AiAssistantAside.tsx';

// Vitest picks the node build of react-resizable-panels, which never lays its panels out, and the
// new dagboard's page fails without their sizes. The stand-ins show every panel.
vi.mock('react-resizable-panels', () => ({
  Panel: forwardRef(function Panel({ children }: PropsWithChildren, ref) {
    useImperativeHandle(ref, () => ({
      collapse: () => undefined,
      expand: () => undefined,
      getId: () => '',
      getSize: () => 50,
      isCollapsed: () => false,
      isExpanded: () => true,
      resize: () => undefined,
    }));
    return <div>{children}</div>;
  }),
  PanelGroup: forwardRef(function PanelGroup({ children }: PropsWithChildren, ref) {
    useImperativeHandle(ref, () => ({ getId: () => '', getLayout: () => [], setLayout: () => undefined }));
    return <div>{children}</div>;
  }),
  PanelResizeHandle: () => null,
}));

const KEY = 'sk-ant-api03-app-test-key-0123456789';
// Where backend-worker keeps it
const STORED = 'microquant.assistant.key';
const QUESTION = 'Show a stock’s prices, with their 20-day moving average';
const NEW = '/dagboards/_new';

const prompt = () => find<HTMLTextAreaElement>('textarea[aria-label="What do you want to dagboard?"]');
const panelInput = () => document.querySelector('input[aria-label="Ask the assistant"]');
const WAITING = 'Ready to build this. Link an AI first, and I’ll start.';
/** What the panel says it is, under its input or in its place. */
const disclosure = () => document.querySelector('[data-testid="assistant-disclosure"]')?.textContent;

/** The assistant's panel, once it shows the question waiting for an AI, with the note and the Set up AI card under it. */
const waitingPanel = () =>
  eventually(() => {
    const panel = document.querySelector<HTMLElement>('aside');
    expect(panel?.textContent).toContain(`${QUESTION}${WAITING}Set up AI`);
    expect(panelInput()).toBeNull();
    return panel!;
  });

/** Types `value` into the prompt, which React controls. */
async function typeInto(textarea: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, value);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Presses Enter in `textarea`, with Shift or not, and `init`'s other keys: false when the prompt took it, so no new line goes in. */
function pressEnter(textarea: HTMLTextAreaElement, shiftKey = false, init: KeyboardEventInit = {}): boolean {
  let unhandled = true;
  act(() => {
    unhandled = textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey, bubbles: true, cancelable: true, ...init }));
  });
  return unhandled;
}

/** The Set up AI dialog, once Go opens it, whose heading says what setting up is for. */
const linkAiDialog = () =>
  eventually(() => {
    const dialog = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
      (it) => it.querySelector('.mantine-Modal-title')?.textContent === 'Set up AI to start building',
    );
    expect(dialog, 'the Set up AI dialog').toBeDefined();
    return dialog!;
  });

const buttonIn = (dialog: HTMLElement, text: string) => [...dialog.querySelectorAll('button')].find((it) => it.textContent === text)!;

const go = () => document.querySelector<HTMLButtonElement>('button[aria-label="Go"]')!;
const chips = () => [...document.querySelectorAll('[data-testid="prompt-files"] .mantine-Pill-label')].map((it) => it.textContent);

/** A file, with the arrayBuffer() jsdom's lacks. */
function fileNamed(name: string, text = '{}'): File {
  const bytes = new TextEncoder().encode(text);
  return Object.assign(new File([bytes], name), { arrayBuffer: async () => bytes.slice().buffer });
}

/** Picks `files` from the prompt's +, as the user does from the file chooser. */
async function addFiles(files: File[]) {
  const input = await find<HTMLInputElement>('[data-prompt] input[type="file"]');
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/** Drops `files` on the prompt, as the user does from another window, those named in `folders` being folders. */
async function drop(files: File[], folders: string[] = []) {
  const frame = await find('[data-prompt]');
  const items = files.map(({ name }) => ({ kind: 'file', webkitGetAsEntry: () => ({ name, isDirectory: folders.includes(name) }) }));
  for (const type of ['dragover', 'drop']) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { files, items, types: ['Files'] } });
    await act(async () => {
      frame.dispatchEvent(event);
    });
  }
}

/** Pastes `text` in the prompt, as the user does from the clipboard. */
async function paste(text: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: (type: string) => (type === 'text/plain' ? text : '') } });
  await act(async () => {
    (await prompt()).dispatchEvent(event);
  });
  return event.defaultPrevented;
}

/** Drops a link to `list`'s URLs on the prompt, as the user does from another tab: resolves to whether the drop was cancelled. */
async function dropLink(list: string): Promise<boolean> {
  const frame = await find('[data-prompt]');
  let cancelled = false;
  for (const type of ['dragover', 'drop']) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    const getData = (format: string) => (format === 'text/uri-list' ? list : '');
    Object.defineProperty(event, 'dataTransfer', { value: { files: [], types: ['text/uri-list', 'text/plain'], getData } });
    await act(async () => {
      frame.dispatchEvent(event);
    });
    cancelled = event.defaultPrevented;
  }
  return cancelled;
}

const CONVERTED: CodeImportResult = {
  answer: 'Here is your dagboard.',
  bundle: new Uint8Array([1, 2, 3]),
  report: { dagboard: 'prices', summary: 'The monthly sales of four regions.', map: [], checks: [], missingPackages: [] },
};

const PREVIEW: BundlePreview = {
  formatVersion: 1,
  readable: true,
  edition: 'single-user',
  build: 'dev',
  backup: false,
  runtimes: [],
  dagboards: [{ id: 'prices', searchMetadata: null, snapshot: false, exists: false }],
  functions: [{ id: '_private/load_sales', exists: false }],
  data: [],
  settings: [],
  missingRuntimes: [],
  missingBricks: [],
};

const IMPORTED: BundleImport = {
  imported: { dagboards: ['prices'], functions: ['_private/load_sales'], data: [], settings: [] },
  skipped: { dagboards: [], functions: [], data: [], settings: [] },
  missingRuntimes: [],
  missingBricks: [],
};

async function withDagboard() {
  const { backend } = await openApp('/');
  await backend.dagboardRepository.put(
    { org: '_root', bucket: '_private', id: 'prices' },
    settingsAndLayouts as unknown as DagboardJson,
    { singleValue: { description: 'Prices' } },
  );
}

describe('the prompt', () => {
  it('is large on the first visit, and one line above the dagboards once there is one', async () => {
    await openApp('/');
    expect((await prompt()).closest('[data-prompt]')?.getAttribute('data-prompt')).toBe('large');
    await find('h1', 'What do you want to dagboard?');

    await withDagboard();
    await openApp('/');
    await find('.dashboard-card');
    expect((await prompt()).closest('[data-prompt]')?.getAttribute('data-prompt')).toBe('line');
  });

  it("takes files from its + and from a drop, as chips, with what the vendor gets, or why the conversion wouldn't take them", async () => {
    sessionStorage.setItem(STORED, KEY);
    await openApp('/');
    await typeInto(await prompt(), QUESTION);
    await addFiles([fileNamed('prices.json')]);
    expect(chips()).toEqual(['prices.json']);
    await find('[role="alert"]', 'prices.json is a data file: add the notebook, module, or project that reads it.');
    expect(go().disabled).toBe(true);

    // A folder dropped with it is left out, and the line says so until files are added again
    await drop([fileNamed('sales.ipynb'), fileNamed('data')], ['data']);
    expect(chips()).toEqual(['prices.json', 'sales.ipynb']);
    await find('[role="alert"]', 'data is a folder: add the files in it.');
    await drop([fileNamed('sales.ipynb')]);
    expect(chips()).toEqual(['prices.json', 'sales.ipynb']);
    await eventually(() => expect(document.querySelector('[role="alert"]')).toBeNull());
    await find(
      '[data-testid="prompt-vendor"]',
      "Anthropic gets your code, the data files the assistant reads, your prompt and the Logic Bricks' results, with your key.",
    );
    expect(go().disabled).toBe(false);

    // A workbook beside the notebook, then alone
    await addFiles([fileNamed('sales.xlsx')]);
    await find('[role="alert"]', 'A conversion takes one file of code at a time: remove sales.xlsx or sales.ipynb.');
    expect(go().disabled).toBe(true);
    await click(await find('button[aria-label="Remove sales.ipynb"]'));
    await find('[role="alert"]', 'A workbook holds its data, so it takes no data files: remove prices.json.');
    await click(await find('button[aria-label="Remove prices.json"]'));
    expect(chips()).toEqual(['sales.xlsx']);
    await eventually(() =>
      expect(document.querySelector('[data-testid="prompt-vendor"]')?.textContent).toMatch(/^Anthropic gets the workbook's formulas and layout/),
    );
    expect(go().disabled).toBe(false);
    // Nothing reached the vendor, nor the panel
    expect(drawerShown(useRightDrawer.getState(), isWide())).toBe(false);
  });

  it("keeps the focus in place as chips go: on the next chip's remove button, else the one before, else the prompt", async () => {
    await openApp('/');
    await addFiles([fileNamed('sales.ipynb'), fileNamed('prices.csv'), fileNamed('rates.csv')]);
    expect(chips()).toEqual(['sales.ipynb', 'prices.csv', 'rates.csv']);
    const remove = (name: string) => find<HTMLButtonElement>(`button[aria-label="Remove ${name}"]`);
    // As a key press on the focused button
    const press = async (name: string) => {
      const button = await remove(name);
      button.focus();
      await click(button);
    };

    await press('prices.csv');
    expect(chips()).toEqual(['sales.ipynb', 'rates.csv']);
    expect(document.activeElement).toBe(await remove('rates.csv'));
    await press('rates.csv');
    expect(chips()).toEqual(['sales.ipynb']);
    expect(document.activeElement).toBe(await remove('sales.ipynb'));
    await press('sales.ipynb');
    expect(document.querySelector('[data-testid="prompt-files"]')).toBeNull();
    expect(document.activeElement).toBe(await prompt());
  });

  it('takes a CSV file alone, which Go converts with the prompt, and makes it the data of the code beside it', async () => {
    sessionStorage.setItem(STORED, KEY);
    const { backend } = await openApp('/');
    const convert = vi.spyOn(backend.codeImport!, 'convert').mockReturnValue(new Promise(() => {}));
    await typeInto(await prompt(), QUESTION);
    await addFiles([fileNamed('sales.csv', 'month,units')]);
    expect(chips()).toEqual(['sales.csv']);
    await find(
      '[data-testid="prompt-vendor"]',
      "Anthropic gets the CSV file's columns and first 10 rows, your prompt and the first 10 rows of the Logic Bricks' results, with your key. The rest of its data stays in this browser.",
    );
    expect(go().disabled).toBe(false);

    // Two CSV files need the code that reads them, which makes them its data
    await addFiles([fileNamed('prices.csv', 'month,price')]);
    await find(
      '[role="alert"]',
      'A conversion takes one CSV file at a time, or the code that reads them: remove prices.csv, or add the notebook, module, or project that reads them.',
    );
    expect(go().disabled).toBe(true);
    await drop([fileNamed('sales.ipynb')]);
    await eventually(() => expect(document.querySelector('[role="alert"]')).toBeNull());
    await find(
      '[data-testid="prompt-vendor"]',
      "Anthropic gets your code, the data files the assistant reads, your prompt and the Logic Bricks' results, with your key.",
    );
    await click(await find('button[aria-label="Remove sales.ipynb"]'));
    await click(await find('button[aria-label="Remove prices.csv"]'));

    // Alone, it's the conversion's code, with no data files
    await click(go());
    await eventually(() => expect(convert).toHaveBeenCalledTimes(1));
    const [request] = convert.mock.calls[0]!;
    expect([request.code.name, request.data, request.prompt]).toEqual(['sales.csv', [], QUESTION]);
  });

  it('Go with a file opens the draft, with the panel converting it step by step under the prompt and its files, whose Review and import imports the dagboard', async () => {
    sessionStorage.setItem(STORED, KEY);
    await withDagboard();
    const { backend, router } = await openApp('/');
    const convert = vi.spyOn(backend.codeImport!, 'convert').mockImplementation(async (_request, onOperation) => {
      onOperation({ agent: 'notebook', operation: 'analyze_code', target: 'sales.ipynb' });
      onOperation({ agent: 'notebook', operation: 'create_function', target: '_private/load_sales' });
      return CONVERTED;
    });
    vi.spyOn(backend.bundles!, 'preview').mockResolvedValue(PREVIEW);
    const imported = vi.spyOn(backend.bundles!, 'import').mockResolvedValue(IMPORTED);
    const createThread = vi.spyOn(backend.assistant, 'createThread');
    await typeInto(await prompt(), QUESTION);
    await addFiles([fileNamed('sales.ipynb', '{"cells": []}'), fileNamed('sales.csv', 'month,units')]);
    await click(go());

    await eventually(() => expect(router.state.location.pathname).toBe(NEW));
    await eventually(() => expect(drawerShown(useRightDrawer.getState(), isWide())).toBe(true));
    const summary = await find('aside [data-testid="conversion-summary"]', 'The monthly sales of four regions.');
    const panel = summary.closest('aside')!;
    expect([...panel.querySelectorAll('[data-testid="question-files"] span')].map((it) => it.textContent)).toEqual(['sales.ipynb', 'sales.csv']);
    expect(panel.textContent).toContain(QUESTION);
    expect([...panel.querySelectorAll('[data-testid="conversion-operations"] li')].map((it) => it.textContent)).toEqual([
      'Analysed sales.ipynb',
      'Wrote the Logic Brick load_sales',
    ]);
    const [request] = convert.mock.calls[0]!;
    expect(request.code.name).toBe('sales.ipynb');
    expect(request.data.map(({ name }) => name)).toEqual(['sales.csv']);
    expect(request.prompt).toBe(QUESTION);
    // It's the conversion's, not a conversation's, and the prompt starts empty next time
    expect(createThread).not.toHaveBeenCalled();
    expect(usePromptText.getState()).toMatchObject({ text: '', files: [] });

    await click([...panel.querySelectorAll('button')].find((it) => it.textContent === 'Review and import')!);
    await find('[role="dialog"] [data-testid="code-import-summary"]', 'The monthly sales of four regions.');
    expect(convert).toHaveBeenCalledTimes(1);
    await click([...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((it) => it.textContent === 'Import')!);
    expect(imported).toHaveBeenCalledWith(CONVERTED.bundle, 'skip');
    await eventually(() => expect(router.state.location.pathname).toBe('/dagboards/prices'));
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
    await eventually(() => expect(document.querySelector('aside')?.textContent).not.toContain('Review and import'));
  });

  it("takes a GitHub repo's URL pasted or dropped alone as a chip, and Go converts the repo with the files as its data, whose review names the repo and the commit", async () => {
    sessionStorage.setItem(STORED, KEY);
    const { backend, router } = await openApp('/');
    const commit = 'a'.repeat(40);
    const convert = vi.spyOn(backend.codeImport!, 'convert');
    const convertRepo = vi.spyOn(backend.codeImport as Required<CodeImport>, 'convertRepo').mockImplementation(async (_request, onOperation) => {
      onOperation({ agent: 'project', operation: 'analyze_project', target: 'sales.zip' });
      return { ...CONVERTED, source: { repo: 'github.com/ada/sales', ref: 'main', commit } };
    });
    vi.spyOn(backend.bundles!, 'preview').mockResolvedValue(PREVIEW);
    await typeInto(await prompt(), QUESTION);

    // Only a repo's URL alone: text around it, or another host's repo, pastes as text
    expect(await paste('see https://github.com/ada/sales')).toBe(false);
    expect(await paste('https://gitlab.com/ada/sales')).toBe(false);
    expect(chips()).toEqual([]);
    expect(await paste(' https://github.com/ada/sales ')).toBe(true);
    expect(chips()).toEqual(['github.com/ada/sales']);
    // A dropped link takes its place, and another page's link, dropped beside the text, is refused
    // rather than opened in the tab
    await dropLink('# a comment\r\nhttps://github.com/ada/sales/tree/main/report\r\n');
    expect(chips()).toEqual(['github.com/ada/sales/tree/main/report']);
    expect(await dropLink('https://example.com/report')).toBe(true);
    expect(chips()).toEqual(['github.com/ada/sales/tree/main/report']);
    expect((await prompt()).value).toBe(QUESTION);

    // A file of code beside it is refused, and data files are the repo's
    await addFiles([fileNamed('run.py', 'print(1)')]);
    await find('[role="alert"]', 'A conversion takes a repo or a file of code: remove run.py or github.com/ada/sales/tree/main/report.');
    expect(go().disabled).toBe(true);
    await click(await find('button[aria-label="Remove run.py"]'));
    await addFiles([fileNamed('sales.csv', 'month,units')]);
    // The vendor's line in the problem's place
    await find(
      '[data-testid="prompt-vendor"]',
      "Anthropic gets your code, the data files the assistant reads, your prompt and the Logic Bricks' results, with your key.",
    );
    await click(go());

    await eventually(() => expect(router.state.location.pathname).toBe(NEW));
    const summary = await find('aside [data-testid="conversion-summary"]', 'The monthly sales of four regions.');
    const panel = summary.closest('aside')!;
    expect([...panel.querySelectorAll('[data-testid="question-files"] span')].map((it) => it.textContent)).toEqual([
      'github.com/ada/sales/tree/main/report',
      'sales.csv',
    ]);
    const [request] = convertRepo.mock.calls[0]!;
    expect(request.repo).toBe('https://github.com/ada/sales/tree/main/report');
    expect(request.data.map(({ name }) => name)).toEqual(['sales.csv']);
    expect(request.prompt).toBe(QUESTION);
    expect(convert).not.toHaveBeenCalled();
    expect(usePromptText.getState()).toMatchObject({ text: '', files: [], repo: '' });

    await click([...panel.querySelectorAll('button')].find((it) => it.textContent === 'Review and import')!);
    await find('[role="dialog"] [data-testid="code-import-source"]', 'Converted from github.com/ada/sales at main, commit aaaaaaa. Open it on GitHub');
    expect(convertRepo).toHaveBeenCalledTimes(1);
  });

  it('Go with a file and no AI set up opens the draft with the prompt and its files waiting, then Set up AI over it, whose Start building starts the conversion', async () => {
    const { backend, router } = await openApp('/');
    const convert = vi.spyOn(backend.codeImport!, 'convert').mockReturnValue(new Promise(() => {}));
    await addFiles([fileNamed('sales.ipynb', '{"cells": []}')]);
    // With no text, the files are the prompt
    await click(go());

    await eventually(() => expect(router.state.location.pathname).toBe(NEW));
    const panel = await eventually(() => {
      const found = document.querySelector<HTMLElement>('aside');
      expect(found?.textContent).toContain(`sales.ipynb${WAITING}Set up AI`);
      return found!;
    });
    expect(panelInput()).toBeNull();
    const dialog = await linkAiDialog();
    expect(convert).not.toHaveBeenCalled();
    // The prompt keeps its files until an AI is linked
    expect(usePromptText.getState().files.map(({ name }) => name)).toEqual(['sales.ipynb']);
    await typeIntoInput(dialog.querySelector<HTMLInputElement>('input[type="password"]')!, KEY);
    await click(buttonIn(dialog, 'Start building'));

    await eventually(() => expect(convert).toHaveBeenCalledTimes(1));
    expect(convert.mock.calls[0]![0].prompt).toBe('');
    await eventually(() => expect(panel.textContent).toContain('Working on it…'));
    expect(panel.textContent).not.toContain(WAITING);
    expect(usePromptText.getState().files).toEqual([]);
  });

  it("sends with Enter, and leaves Shift+Enter's new line: Go opens a new dagboard with the assistant's panel, which asks the text and takes the next question", async () => {
    sessionStorage.setItem(STORED, KEY);
    const { backend, router } = await openApp('/');
    const createThread = vi.spyOn(backend.assistant, 'createThread');
    // The answer never comes, so the vendor isn't called
    const ask = vi.spyOn(backend.assistant, 'ask').mockReturnValue(new Promise(() => {}));
    const textarea = await prompt();
    expect((await find<HTMLButtonElement>('button[aria-label="Go"]')).disabled).toBe(true);

    await typeInto(textarea, QUESTION);
    expect(pressEnter(textarea, true)).toBe(true);
    // The Enter that confirms an input method's word, as Safari sends it after the composition ends
    expect(pressEnter(textarea, false, { keyCode: 229 })).toBe(true);
    expect(pressEnter(textarea, false, { isComposing: true })).toBe(true);
    expect(router.state.location.pathname).toBe('/');
    expect(createThread).not.toHaveBeenCalled();

    expect(pressEnter(textarea)).toBe(false);
    await eventually(() => expect(router.state.location.pathname).toBe(NEW));
    await eventually(() => expect(drawerShown(useRightDrawer.getState(), isWide())).toBe(true));
    await find('h2', 'Assistant');
    expect(disclosure()).toBe(aiDisclosure());
    await eventually(() => expect(ask).toHaveBeenCalled());
    expect(createThread.mock.calls).toEqual([[QUESTION]]);
    expect(ask.mock.calls[0]![1]).toBe(QUESTION);
    await eventually(() => expect(document.activeElement).toBe(panelInput()));
    // The prompt starts empty next time
    expect(usePromptText.getState().text).toBe('');
  });

  it("sends an Enter or a Go pressed before the AI's status is read once it's read, unless the text changed meanwhile", async () => {
    // The status, which the monoserver's worker reads, comes once `read` is called
    let read = () => {};
    const { router } = await openApp('/', (_, backend) => {
      const status = backend.assistantKey!.status.bind(backend.assistantKey);
      const gate = new Promise<void>((resolve) => {
        read = resolve;
      });
      vi.spyOn(backend.assistantKey!, 'status').mockImplementation(() => gate.then(status));
    });
    const textarea = await prompt();
    await typeInto(textarea, QUESTION);
    expect(go().disabled).toBe(false);
    // Changed after the Enter, the text waits for another
    expect(pressEnter(textarea)).toBe(false);
    await typeInto(textarea, `${QUESTION}.`);
    // A Go, which the first visit's copy of the home presses for an Enter in its prompt
    await click(go());
    await typeInto(textarea, QUESTION);
    await act(async () => read());
    await act(async () => {});
    expect(router.state.location.pathname).toBe('/');

    expect(pressEnter(textarea)).toBe(false);
    await eventually(() => expect(router.state.location.pathname).toBe(NEW));
    await waitingPanel();
    await linkAiDialog();
  });

  it("sends an Enter pressed before the AI's status is read, once it's read", async () => {
    let read = () => {};
    const { router } = await openApp('/', (_, backend) => {
      const status = backend.assistantKey!.status.bind(backend.assistantKey);
      const gate = new Promise<void>((resolve) => {
        read = resolve;
      });
      vi.spyOn(backend.assistantKey!, 'status').mockImplementation(() => gate.then(status));
    });
    const textarea = await prompt();
    await typeInto(textarea, QUESTION);
    expect(pressEnter(textarea)).toBe(false);
    await act(async () => {});
    expect(router.state.location.pathname).toBe('/');

    await act(async () => read());
    await eventually(() => expect(router.state.location.pathname).toBe(NEW));
    await waitingPanel();
    await linkAiDialog();
  });

  it("opens the dagboard the assistant saves, with the panel still open and a line for each thing it made", async () => {
    sessionStorage.setItem(STORED, KEY);
    await withDagboard();
    const { backend, router } = await openApp('/');
    const answer = {
      id: 'answer-prices',
      role: 'assistant',
      content: 'Your dagboard is ready.',
      operations: [
        { type: 'create_function', id: '_private/prices' },
        { type: 'save_dagboard', id: 'mq.dagboard.Dagboard/_root/_private/prices' },
      ],
    };
    // The answer, and the conversation as the monoserver would keep it with the answer
    vi.spyOn(backend.assistant, 'ask').mockResolvedValue({ response: answer });
    vi.spyOn(backend.assistant, 'history').mockResolvedValue({ messages: [{ id: 'question', role: 'user', content: QUESTION }, answer] });

    await typeInto(await prompt(), QUESTION);
    await click(await find('button[aria-label="Go"]'));
    await eventually(() => expect(router.state.location.pathname).toBe('/dagboards/prices'));
    expect(drawerShown(useRightDrawer.getState(), isWide())).toBe(true);
    const lines = await find('[data-testid="assistant-operations"]');
    expect([...lines.children].map((line) => line.textContent)).toEqual(['Created the Logic Brick prices', 'Saved the dagboard prices']);
  });

  it('opens the draft with no AI linked, its question waiting in the panel, then Set up AI over it, whose Start building starts the build', async () => {
    const { backend, router } = await openApp('/');
    const createThread = vi.spyOn(backend.assistant, 'createThread');
    vi.spyOn(backend.assistant, 'ask').mockReturnValue(new Promise(() => {}));
    const textarea = await prompt();
    await typeInto(textarea, QUESTION);
    expect(pressEnter(textarea)).toBe(false);

    // The draft first, with the panel holding the question
    await eventually(() => expect(router.state.location.pathname).toBe(NEW));
    // the panel opens as the draft's page mounts, which can be a render after the path changes
    await eventually(() => expect(drawerShown(useRightDrawer.getState(), isWide())).toBe(true));
    await waitingPanel();
    expect(disclosure()).toBe(aiDisclosure());
    const dialog = await linkAiDialog();
    expect(router.state.location.pathname).toBe(NEW);
    expect(createThread).not.toHaveBeenCalled();
    await typeIntoInput(dialog.querySelector<HTMLInputElement>('input[type="password"]')!, KEY);
    await click(buttonIn(dialog, 'Start building'));

    expect(sessionStorage.getItem(STORED)).toBe(KEY);
    await eventually(() => expect(createThread.mock.calls).toEqual([[QUESTION]]));
    expect(router.state.location.pathname).toBe(NEW);
    await eventually(() => expect(panelInput()).not.toBeNull());
    expect(document.querySelector('aside')?.textContent).not.toContain(WAITING);
    // The prompt starts empty next time
    expect(usePromptText.getState().text).toBe('');
  });

  it("keeps the draft and its question from Set up AI's Explore samples first, and the prompt its text, until an AI is set up", async () => {
    const { backend, router } = await openApp('/');
    const createThread = vi.spyOn(backend.assistant, 'createThread');
    vi.spyOn(backend.assistant, 'ask').mockReturnValue(new Promise(() => {}));
    await typeInto(await prompt(), QUESTION);
    await click(await find('button[aria-label="Go"]'));

    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await click(buttonIn(await linkAiDialog(), 'Explore samples first'));
    await eventually(() => expect(open.mock.calls).toEqual([['/samples/', '_blank', 'noopener']]));
    expect(router.state.location.pathname).toBe(NEW);
    expect(sessionStorage.getItem(STORED)).toBeNull();
    expect(createThread).not.toHaveBeenCalled();
    await waitingPanel();

    // Back on the home, the prompt has its text
    await navigated(router, () => router.navigate({ to: '/' }));
    await eventually(async () => expect((await prompt()).value).toBe(QUESTION));
    // and back on the draft, the panel has its question, which setting up from the panel's card, in Settings → AI, asks
    act(() => router.history.back());
    await eventually(() => expect(router.state.location.pathname).toBe(NEW));
    const panel = await waitingPanel();
    await click([...panel.querySelectorAll('button')].find((it) => it.textContent === 'Set up AI')!);
    const part = await find('#settings-part-dagboard-to-ai');
    await typeIntoInput(part.querySelector<HTMLInputElement>('input[type="password"]')!, KEY);
    await click(buttonIn(part, 'Save'));
    await eventually(() => expect(createThread.mock.calls).toEqual([[QUESTION]]));
  });
});
