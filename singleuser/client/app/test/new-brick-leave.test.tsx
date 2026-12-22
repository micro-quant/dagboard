// @vitest-environment jsdom
// A new brick's edited code asks before it's lost: with code that differs from what the brick
// started with, its template or a Make draft's code, a reload or a closed tab asks first, as a saved
// brick's unsaved code does. An untouched new brick, from the template or a draft, asks nothing.
// Make's new brick from a page with unsaved code asks first, and hands its draft over only once
// the user leaves: Cancel keeps the code and leaves no draft for the next new brick. On a new
// brick's own page, Discard changes starts it again from its template.
import { act, forwardRef, useImperativeHandle, type PropsWithChildren } from 'react';
import { setBrickDraft, useBrickDraft } from '@microquant/ui-core/functions/brick-draft.ts';
import { PYTHON_TEMPLATE } from '@microquant/ui-core/functions/brick-language.ts';
import { LINK_BRICK_TEMPLATE } from '@microquant/ui-core/functions/link-brick.ts';
import { describe, expect, it, vi } from 'vitest';
import { click, eventually, find, openApp, store } from './app.tsx';

// Vitest picks the node build of react-resizable-panels, which never lays its panels out, and the
// brick's page fails without their sizes. The stand-ins show every panel.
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

// The brick's editor is a text area, with no Monaco to load in jsdom
vi.mock('../src/monaco.ts', () => ({ monaco: {} }));
vi.mock('@monaco-editor/react', () => ({
  default: ({ value, options, onChange }: { value?: string; options?: { readOnly?: boolean }; onChange?: (value: string) => void }) =>
    options?.readOnly ? <pre>{value}</pre> : <textarea data-editor="code" value={value} onChange={(event) => onChange?.(event.target.value)} />,
  loader: { config: () => undefined },
}));

// jsdom's elements don't scroll, and the brick's page scrolls its console to the end
HTMLElement.prototype.scrollTo = () => undefined;

const NEW_BRICK = '/bricks/_new';
const DOUBLE = 'def handle(x: float = 1) -> float:\n    return x * 2\n';
const CODE = 'def handle(x: float = 2) -> float:\n    return x * 21\n';
// An AI key, kept where backend-worker keeps it, so Make's prompt asks the assistant
const KEY = 'sk-ant-api03-new-brick-leave-test-key-0123';
const STORED = 'microquant.assistant.key';

const editor = () => document.querySelector<HTMLTextAreaElement>('textarea[data-editor="code"]');
const prompt = () =>
  [...document.querySelectorAll<HTMLElement>('.mantine-Modal-content')].find((it) => it.textContent?.includes('Unsaved changes'));
const promptButton = (label: string) => [...(prompt()?.querySelectorAll('button') ?? [])].find((it) => it.textContent === label)!;

/** Whether a reload or a closed tab would ask first. */
function asksOnLeaving() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

const makeDialog = () =>
  [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((it) => it.querySelector('.mantine-Modal-title')?.textContent === 'Make a…');
const makeCard = (kind: string) => makeDialog()!.querySelector<HTMLElement>(`[role="radio"][data-make="${kind}"]`)!;

/** Make → a new brick of `kind`, with `question` for the assistant, from the sidebar's Make or the rail's. */
async function make(kind: 'logic' | 'link', question: string) {
  await click(await find('[data-testid="sidebar-make"], [data-testid="sidebar-rail"] button[aria-label="Make"]'));
  await eventually(() => expect(makeDialog()).toBeDefined());
  await click(makeCard(kind));
  const textarea = await eventually(() => {
    const it = makeDialog()!.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(it.disabled).toBe(false);
    return it;
  });
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, question);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(makeDialog()!.querySelector<HTMLButtonElement>('[data-testid="make-go"]')!);
}

/** Make → Start blank, a new brick of `kind` with no prompt. */
async function startBlank(kind: 'logic' | 'link') {
  await click(await find('[data-testid="sidebar-make"], [data-testid="sidebar-rail"] button[aria-label="Make"]'));
  await eventually(() => expect(makeDialog()).toBeDefined());
  await click(makeCard(kind));
  await click(makeDialog()!.querySelector<HTMLButtonElement>('[data-testid="make-go"]')!);
}

/** Types `code` into the editor, which React controls. */
async function typeCode(code: string) {
  await act(async () => {
    const textarea = editor()!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, code);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe("a new brick's code", () => {
  it('asks before a reload once it differs from the template, and not while it is the template', async () => {
    await openApp(NEW_BRICK);
    await eventually(() => expect(editor()?.value).toBe(PYTHON_TEMPLATE));
    expect(asksOnLeaving()).toBe(false);

    await typeCode(`${PYTHON_TEMPLATE}# my precious work\n`);
    await eventually(() => expect(asksOnLeaving()).toBe(true));

    // Back to the template, there's nothing to lose
    await typeCode(PYTHON_TEMPLATE);
    await eventually(() => expect(asksOnLeaving()).toBe(false));
  });

  it("starts from a Make draft's code, which asks nothing until it's edited", async () => {
    setBrickDraft({ code: DOUBLE });
    await openApp(NEW_BRICK);
    await eventually(() => expect(editor()?.value).toBe(DOUBLE));
    expect(asksOnLeaving()).toBe(false);

    await typeCode(`${DOUBLE}# edited\n`);
    await eventually(() => expect(asksOnLeaving()).toBe(true));
  });

  it("goes from a new Link Brick to a new Logic Brick's template, and asks first once the Link Brick's code is edited", async () => {
    const { router } = await openApp(`${NEW_BRICK}?kind=link`);
    await eventually(() => expect(editor()?.value).toBe(LINK_BRICK_TEMPLATE));
    await act(async () => router.history.push(NEW_BRICK));
    await eventually(() => expect(editor()?.value).toBe(PYTHON_TEMPLATE));
    expect(prompt()).toBeUndefined();
    expect(asksOnLeaving()).toBe(false);

    await act(async () => router.history.push(`${NEW_BRICK}?kind=link`));
    await eventually(() => expect(editor()?.value).toBe(LINK_BRICK_TEMPLATE));
    await typeCode(`${LINK_BRICK_TEMPLATE}# my precious work\n`);
    await eventually(() => expect(asksOnLeaving()).toBe(true));

    // Cancel stays with the Link Brick's code
    await act(async () => router.history.push(NEW_BRICK));
    await eventually(() => expect(prompt()).toBeDefined());
    await act(async () => promptButton('Cancel').click());
    await eventually(() => expect(prompt()).toBeUndefined());
    expect(router.state.location.search).toEqual({ kind: 'link' });
    expect(editor()!.value).toContain('# my precious work');

    // Discard changes goes, to the Logic Brick's template
    await act(async () => router.history.push(NEW_BRICK));
    await eventually(() => expect(prompt()).toBeDefined());
    await act(async () => promptButton('Discard changes').click());
    await eventually(() => expect(editor()?.value).toBe(PYTHON_TEMPLATE));
    expect(router.state.location.search).toEqual({});
    expect(asksOnLeaving()).toBe(false);
  });
});

describe("Make's new brick from a page with unsaved code", () => {
  // The app with an AI linked, whose assistant writes no code until the test ends
  async function opening(path: string) {
    sessionStorage.setItem(STORED, KEY);
    const app = await openApp(path);
    const suggestCode = vi.spyOn(app.backend.assistant, 'suggestCode').mockImplementation(() => new Promise(() => undefined));
    return { ...app, suggestCode };
  }

  it("asks before a new brick's edited code is replaced: Cancel keeps it and asks the assistant nothing, Discard changes starts the new brick", async () => {
    const { router, suggestCode } = await opening(NEW_BRICK);
    await eventually(() => expect(editor()?.value).toBe(PYTHON_TEMPLATE));
    await typeCode(`${PYTHON_TEMPLATE}# my precious work\n`);
    await eventually(() => expect(asksOnLeaving()).toBe(true));

    await make('link', 'doubles a float');
    await eventually(() => expect(prompt()).toBeDefined());
    // Nothing is replaced while the prompt asks
    expect(editor()!.value).toContain('# my precious work');
    expect(suggestCode).not.toHaveBeenCalled();
    await act(async () => promptButton('Cancel').click());
    await eventually(() => expect(prompt()).toBeUndefined());
    expect(editor()!.value).toContain('# my precious work');
    expect(router.state.location.search).toEqual({});
    expect(useBrickDraft.getState().draft).toBeUndefined();
    expect(suggestCode).not.toHaveBeenCalled();

    await make('link', 'doubles a float');
    await eventually(() => expect(prompt()).toBeDefined());
    await act(async () => promptButton('Discard changes').click());
    await eventually(() => expect(router.state.location.search).toEqual({ kind: 'link' }));
    await eventually(() => expect(editor()?.value).toBe(LINK_BRICK_TEMPLATE));
    await eventually(() => expect(suggestCode).toHaveBeenCalledOnce());
    expect(suggestCode.mock.calls[0]![0]).toMatch(/doubles a float$/);
  });

  it("starts a new brick of the same kind again from its template, on its own page, once the user discards its edited code", async () => {
    for (const [kind, path, template] of [
      ['logic', NEW_BRICK, PYTHON_TEMPLATE],
      ['link', `${NEW_BRICK}?kind=link`, LINK_BRICK_TEMPLATE],
    ] as const) {
      const { router } = await openApp(path);
      await eventually(() => expect(editor()?.value).toBe(template));
      await typeCode(`${template}# my precious work\n`);
      await eventually(() => expect(asksOnLeaving()).toBe(true));

      // Cancel keeps the code
      await startBlank(kind);
      await eventually(() => expect(prompt()).toBeDefined());
      await act(async () => promptButton('Cancel').click());
      await eventually(() => expect(prompt()).toBeUndefined());
      expect(editor()!.value).toContain('# my precious work');
      expect(useBrickDraft.getState().draft).toBeUndefined();

      // Discard changes starts the brick again, on the same page
      await startBlank(kind);
      await eventually(() => expect(prompt()).toBeDefined());
      await act(async () => promptButton('Discard changes').click());
      await eventually(() => expect(editor()?.value).toBe(template));
      expect(router.state.location.pathname).toBe(NEW_BRICK);
      expect(asksOnLeaving()).toBe(false);
      expect(useBrickDraft.getState().draft).toBeUndefined();
    }
  });

  it("leaves no draft after Cancel on a saved brick's prompt, so the next new brick asks the assistant nothing", async () => {
    await openApp('/~');
    await store.save({
      type: 'mq.faasd.FunctionInfo',
      id: 'times21',
      object: { '@type': 'mq.faasd.FunctionInfo', metadata: { doc: 'The times21 brick', kind: '' }, code: CODE },
    });
    const { router, suggestCode } = await opening('/bricks/times21');
    await eventually(() => expect(editor()?.value).toBe(CODE));
    await typeCode(`${CODE}# my precious work\n`);

    await make('logic', 'a stale question');
    await eventually(() => expect(prompt()).toBeDefined());
    await act(async () => promptButton('Cancel').click());
    await eventually(() => expect(prompt()).toBeUndefined());
    expect(router.state.location.pathname).toBe('/bricks/times21');
    expect(editor()!.value).toContain('# my precious work');
    expect(useBrickDraft.getState().draft).toBeUndefined();

    // Later, with the code put back, a new brick starts from its template alone
    await typeCode(CODE);
    await act(async () => router.history.push(NEW_BRICK));
    await eventually(() => expect(editor()?.value).toBe(PYTHON_TEMPLATE));
    expect(suggestCode).not.toHaveBeenCalled();
  });
});
