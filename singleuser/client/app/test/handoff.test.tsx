// @vitest-environment jsdom
// The hand-off in the app: /new puts the text in the prompt, which waits for
// Go, with Set up AI open first on the provider picked while no AI is set up; it takes the file the
// hand-off page kept into the conversion, which waits for Convert, or says the file didn't come;
// and it leaves the fragment behind. The page itself is in handoff-page.test.ts, and in a
// browser in e2e/handoff.e2e.ts.
import { usePromptText } from '@microquant/app-shell/Prompt.tsx';
import { File as NodeFile } from 'node:buffer';
import { act } from 'react';
import { HANDOFF_DB, HANDOFF_FILE_TTL_MS, HANDOFF_STORE, handOffFragment, type KeptFile } from '@microquant/contracts/handoff';
import useOverlayStore from '@microquant/ui-core/core/hooks/useOverlayStore.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { click, eventually, find, openApp, typeInto } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';
import { takeHandedOff } from '../src/handoff.ts';

const KEY = 'sk-ant-api03-app-test-key-0123456789';
// Where backend-worker keeps it
const STORED = 'microquant.assistant.key';
const QUESTION = 'Weekly sales by region, with a chart of the totals & a table';
const NOTEBOOK = 'sales_report.ipynb';

/** Keeps `file` as the page does, kept at `at`, and answers its id. */
async function keep(file: File, at = Date.now()): Promise<string> {
  const id = crypto.randomUUID();
  const opening = indexedDB.open(HANDOFF_DB, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(HANDOFF_STORE, { keyPath: 'id' });
  const db = await new Promise<IDBDatabase>((resolve) => (opening.onsuccess = () => resolve(opening.result)));
  const tx = db.transaction(HANDOFF_STORE, 'readwrite');
  tx.objectStore(HANDOFF_STORE).clear();
  tx.objectStore(HANDOFF_STORE).put({ id, bytes: await file.arrayBuffer(), name: file.name, type: file.type, at } satisfies KeptFile);
  await new Promise((resolve) => (tx.oncomplete = resolve));
  db.close();
  return id;
}

// Node's, whose bytes jsdom's doesn't read
const notebook = () => new NodeFile(['{"cells": []}'], NOTEBOOK) as unknown as File;

describe('the kept file', () => {
  beforeEach(() => indexedDB.deleteDatabase(HANDOFF_DB));

  it('is taken once, by its id, within its time', async () => {
    const id = await keep(notebook());
    const taken = await takeHandedOff(id);
    expect(taken?.name).toBe(NOTEBOOK);
    const reader = new FileReader();
    reader.readAsText(taken!);
    await new Promise((done) => (reader.onload = done));
    expect(reader.result).toBe('{"cells": []}');
    expect(await takeHandedOff(id)).toBeNull();
  });

  it("is null by another id, and once it waited too long, and isn't kept after either", async () => {
    const id = await keep(notebook());
    expect(await takeHandedOff('another')).toBeNull();
    expect(await takeHandedOff(id)).toBeNull();
    const old = await keep(notebook(), Date.now() - HANDOFF_FILE_TTL_MS - 1);
    expect(await takeHandedOff(old)).toBeNull();
  });
});

const prompt = () => find<HTMLTextAreaElement>('textarea[aria-label="What do you want to dagboard?"]');

/** The Set up AI dialog, once it opens. */
const linkAiDialog = () =>
  eventually(() => {
    const dialog = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
      (it) => it.querySelector('.mantine-Modal-title')?.textContent === 'Set up AI to start building',
    );
    expect(dialog, 'the Set up AI dialog').toBeDefined();
    return dialog!;
  });

const modal = () => find('.mantine-Modal-content');

describe('/new', () => {
  beforeEach(() => {
    indexedDB.deleteDatabase(HANDOFF_DB);
    usePromptText.setState({ text: '', handedOff: undefined });
  });

  it("puts the text in the home's prompt and opens Set up AI on the provider picked, with no AI set up, and Start building goes on", async () => {
    const { backend, router } = await openApp(`/new#${handOffFragment({ prompt: QUESTION, provider: 'anthropic' })}`);
    const createThread = vi.spyOn(backend.assistant, 'createThread');
    vi.spyOn(backend.assistant, 'ask').mockReturnValue(new Promise(() => {}));
    await eventually(() => expect(router.state.location.href).toBe('/~'));
    expect(router.history.length).toBe(1);
    const dialog = await linkAiDialog();
    expect(dialog.querySelector<HTMLInputElement>('input[aria-haspopup="listbox"]')?.value).toBe('Anthropic');
    expect((await prompt()).value).toBe(QUESTION);
    expect(createThread).not.toHaveBeenCalled();

    await typeInto(dialog.querySelector<HTMLInputElement>('input[type="password"]')!, KEY);
    await click([...dialog.querySelectorAll('button')].find((it) => it.textContent === 'Start building')!);
    await eventually(() => expect(router.state.location.pathname).toBe('/dagboards/_new'));
    await eventually(() => expect(createThread.mock.calls).toEqual([[QUESTION]]));
  });

  it('with an AI linked, leaves the text in the prompt, focused, until Go', async () => {
    sessionStorage.setItem(STORED, KEY);
    const { backend, router } = await openApp(`/new#${handOffFragment({ prompt: QUESTION, provider: 'other' })}`);
    const createThread = vi.spyOn(backend.assistant, 'createThread');
    await eventually(() => expect(router.state.location.href).toBe('/~'));
    const textarea = await prompt();
    await eventually(() => expect(document.activeElement).toBe(textarea));
    expect(textarea.value).toBe(QUESTION);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(createThread).not.toHaveBeenCalled();
    expect(usePromptText.getState().handedOff).toBeUndefined();
  });

  it('leaves a draft in the prompt, focused, with no AI set up, and asks for one only once Go is pressed', async () => {
    const { backend, router } = await openApp(`/new#${handOffFragment({ prompt: QUESTION, draft: true })}`);
    const createThread = vi.spyOn(backend.assistant, 'createThread');
    await eventually(() => expect(router.state.location.href).toBe('/~'));
    const textarea = await prompt();
    await eventually(() => expect(document.activeElement).toBe(textarea));
    expect(textarea.value).toBe(QUESTION);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(createThread).not.toHaveBeenCalled();
    expect(usePromptText.getState().handedOff).toBeUndefined();

    await click(await find('button[aria-label="Go"]'));
    await linkAiDialog();
  });

  it('opens the conversion with the file the frame kept and the text as its prompt, which waits for Convert', async () => {
    sessionStorage.setItem(STORED, KEY);
    const id = await keep(notebook());
    const { backend, router } = await openApp(`/new#${handOffFragment({ file: id, prompt: 'One region at a time' })}`);
    const convert = vi.spyOn(backend.codeImport!, 'convert');
    await eventually(() => expect(router.state.location.href).toBe('/~'));
    expect(useOverlayStore.getState().activeOverlay).toMatchObject({ type: 'convertCode', handedOff: { prompt: 'One region at a time' } });
    await find('[data-testid="code-import-code"]', `${NOTEBOOK} (1 kB)`);
    expect((await modal()).querySelector('textarea')!.value).toBe('One region at a time');
    expect(convert).not.toHaveBeenCalled();
    // It's taken
    expect(await takeHandedOff(id)).toBeNull();
    // The home's prompt keeps nothing of it
    await act(async () => undefined);
    expect(usePromptText.getState().text).toBe('');
  });

  it("says when the file didn't come", async () => {
    sessionStorage.setItem(STORED, KEY);
    const { router } = await openApp(`/new#${handOffFragment({ file: 'gone' })}`);
    await eventually(() => expect(router.state.location.href).toBe('/~'));
    await find('.mantine-Modal-content .mantine-Alert-message', "The file didn't arrive, or took too long. Choose it again here.");
  });

  it('opens the home with nothing to hand off', async () => {
    const { router } = await openApp('/new');
    await eventually(() => expect(router.state.location.href).toBe('/~'));
    expect((await prompt()).value).toBe('');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});
