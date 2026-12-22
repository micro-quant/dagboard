// @vitest-environment jsdom
// Leaving a page with unsaved changes by the sidebar asks first, as a push does: its
// Home and its recent bricks are router links, which went at once. Here a brick's unsaved code, which
// warns as a dagboard's unsaved changes do; useAppRouter.test.tsx has the browser's Back.
import { act, forwardRef, useImperativeHandle, type PropsWithChildren } from 'react';
import { saveHomeSettings } from '@microquant/app-shell/home/settings.ts';
import { recordOpened } from '@microquant/app-shell/sidebar/recent.ts';
import { ROOT_ORG } from '@microquant/contracts/names';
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

const CODE = 'def handle(x: float = 2) -> float:\n    return x * 21\n';

const editor = () => document.querySelector<HTMLTextAreaElement>('textarea[data-editor="code"]');
const prompt = () =>
  [...document.querySelectorAll<HTMLElement>('.mantine-Modal-content')].find((it) => it.textContent?.includes('Unsaved changes'));
const promptButton = (label: string) => [...(prompt()?.querySelectorAll('button') ?? [])].find((it) => it.textContent === label)!;

/** Saves a brick of the user's, as the brick page's Save does once Python has read it. */
async function saveBrick(name: string) {
  await store.save({
    type: 'mq.faasd.FunctionInfo',
    id: name,
    object: { '@type': 'mq.faasd.FunctionInfo', metadata: { doc: `The ${name} brick`, kind: '' }, code: CODE },
  });
}

/** Types `code` into the editor, which React controls. */
async function typeCode(code: string) {
  await act(async () => {
    const textarea = editor()!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, code);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('leaving a brick with unsaved code by the sidebar', () => {
  it("asks on the rail's Home and on a recent brick: Cancel stays with the code, Discard changes goes", async () => {
    saveHomeSettings({ sidebarLists: 'separate' });
    await openApp('/~');
    await saveBrick('times21');
    await saveBrick('plus21');
    recordOpened(ROOT_ORG, 'bricks', '_private/plus21');
    const { router } = await openApp('/bricks/times21');
    await eventually(() => expect(editor()?.value).toBe(CODE));
    await typeCode(`${CODE}# my precious work\n`);

    // The rail's Home, which a brick's page opens with
    await click(await find('[data-testid="sidebar-rail"] a[aria-label="Home"]'));
    await eventually(() => expect(prompt()).toBeDefined());
    await click(promptButton('Cancel'));
    await eventually(() => expect(prompt()).toBeUndefined());
    expect(router.state.location.pathname).toBe('/bricks/times21');
    expect(editor()!.value).toContain('# my precious work');

    // A recent brick, in the expanded sidebar
    await click(await find('[data-testid="sidebar-rail"] button[aria-label="Expand the sidebar"]'));
    const recent = await eventually(() => {
      const link = document.querySelector<HTMLAnchorElement>('[data-testid="sidebar"] a[href^="/bricks/plus21"]');
      expect(link).not.toBeNull();
      return link!;
    });
    await click(recent);
    await eventually(() => expect(prompt()).toBeDefined());
    await click(promptButton('Discard changes'));
    await eventually(() => expect(router.state.location.pathname).toBe('/bricks/plus21'));
  });

  it('goes at once with no unsaved code', async () => {
    await openApp('/~');
    await saveBrick('times21');
    const { router } = await openApp('/bricks/times21');
    await eventually(() => expect(editor()?.value).toBe(CODE));

    await click(await find('[data-testid="sidebar-rail"] a[aria-label="Home"]'));
    await eventually(() => expect(router.state.location.pathname).toBe('/~'));
    expect(prompt()).toBeUndefined();
  });
});
