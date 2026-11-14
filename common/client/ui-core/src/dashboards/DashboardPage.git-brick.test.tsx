// @vitest-environment jsdom
// Edit this brick, on a git library's brick: its code, once changed, is kept until the user cancels
// or saves. Escape doesn't close the dialog, and leaving the page with it asks first, as the
// brick's editor does. Saved, the commit moves the dagboard's nodes, and replaces the library
// across the workspace's other dagboards, where the backend updates libraries.

// First, so its mock of Iconify comes before any module that imports Iconify
import {
  button,
  click,
  container,
  graph,
  graphOff,
  renderPage,
  showView,
  waitForPage,
} from './DashboardPage.testing.tsx';
import { act } from 'react';
import { modals } from '@mantine/modals';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FakePorts } from '../core/backend/fake-backend.ts';
import {
  blurWhenDisabled,
  focusFromKeyboard,
  stopBlurring,
} from '../core/hooks/useBusyFocus.testing.ts';
import useLayoutStore from '../core/hooks/useLayoutStore.ts';
import useOverlayStore from '../core/hooks/useOverlayStore.ts';
import { fakeComputeStream } from '../core/backend/fake-compute-stream.ts';

const BRICK = `github.com/ada/lib@${'a'.repeat(40)}/upper`;
const CODE = 'def handle(text: str) -> str:\n    return text.upper()\n';

vi.mock('@monaco-editor/react', () => ({
  default: ({ value, onChange }: { value?: string; onChange?: (value: string) => void }) => (
    <textarea data-editor="code" value={value} onChange={(event) => onChange?.(event.target.value)} />
  ),
  loader: { config: () => undefined },
}));

describe('Edit this brick', () => {
  afterEach(() => {
    stopBlurring();
    act(() => modals.closeAll());
    act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
    graphOff();
  });

  const dialog = () => document.querySelector<HTMLElement>('[data-testid="edit-git-brick"]');
  const editor = () => dialog()?.querySelector<HTMLTextAreaElement>('textarea[data-editor="code"]');

  async function openDialog(commitGitBrick?: () => Promise<unknown>, more: Partial<FakePorts['workspaceSources']> = {}) {
    const dagboard = JSON.parse(
      JSON.stringify(settingsAndLayouts).replaceAll('test.shared/examples/upper', BRICK)
    ) as DagboardJson;
    const { computeStream, calls } = fakeComputeStream();
    const upper = { doc: 'Upper case', inputs: [{ name: 'text', spec: { dataType: { scalar: 'STRING' } } }], outputs: [{ name: '', dataType: { scalar: 'STRING' } }] };
    const page = await renderPage(
      { computeStream },
      {
        slots: { dagboardToolbar: true },
        dagboard,
        functionCatalog: {
          list: async () => ({ items: { [BRICK]: upper } }),
          get: async () => ({ code: CODE, metadata: upper }),
          validateSyntax: async () => undefined,
        } as FakePorts['functionCatalog'],
        workspaceSources: {
          list: async () => ({ sources: [], kinds: [] }),
          libraryNote: async () => null,
          ...(commitGitBrick && { commitGitBrick }),
          ...more,
        } as FakePorts['workspaceSources'],
      }
    );
    await waitForPage(() => expect(calls).toHaveLength(1));
    act(() => {
      calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2 } });
      calls[0]!.end();
    });
    await waitForPage(() => expect(container.textContent).toContain('Upper case'));
    await click(button('Edit'));
    await showView('Split');
    const node = () => [...graph()!.querySelectorAll("[data-tour='graph-node']")].find((n) => n.getAttribute('aria-label')?.startsWith('upper,'));
    await waitForPage(() => expect(node()).toBeDefined());
    act(() => {
      node()!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    const item = () => [...document.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent?.includes('Edit this brick…'));
    await waitForPage(() => expect(item()).toBeDefined());
    await click(item()!);
    await waitForPage(() => expect(editor()?.value).toBe(CODE));
    return page;
  }

  async function typeCode(code: string) {
    await act(async () => {
      const textarea = editor()!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, code);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  it('stays open with its changed code on Escape', async () => {
    await openDialog();
    await typeCode(`${CODE}# mine\n`);
    await act(async () => {
      editor()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(dialog()).not.toBeNull();
    expect(editor()!.value).toContain('# mine');
  });

  it('gives Save as my commit back the focus that the browser took from it where the commit fails', async () => {
    let fail = () => {};
    await openDialog(
      () =>
        new Promise<never>((_resolve, reject) => {
          fail = () => reject(new Error('The library ada/lib is busy'));
        })
    );
    await typeCode(`${CODE}# mine\n`);
    const blurred = blurWhenDisabled();
    const save = dialog()!.querySelector<HTMLButtonElement>('[data-testid="edit-git-brick-save"]')!;
    focusFromKeyboard(save);
    await click(save);
    await waitForPage(() => expect(blurred()).toBe(1));
    // Meanwhile the focus waits on the dialog, inside its focus trap
    await waitForPage(() => expect(document.activeElement).toBe(save.closest('[role="dialog"]')));

    await act(async () => fail());
    await waitForPage(() => expect(dialog()!.textContent).toContain('The library ada/lib is busy'));
    await waitForPage(() => expect(document.activeElement).toBe(save));
  });

  it('moves the nodes to the commit saved, and opens its use across the other dagboards, as a fork of the library', async () => {
    const FORK = 'e'.repeat(40);
    const commitGitBrick = vi.fn(async () => ({ brick: `github.com/ada/lib@${FORK}/upper`, commit: FORK, branch: 'lib-untitled' }));
    // Never answers, so the update stays at its check
    const checkLibraryUpdate = vi.fn(() => new Promise<never>(() => {}));
    await openDialog(commitGitBrick, { checkLibraryUpdate, applyLibraryUpdate: vi.fn() });
    await typeCode(`${CODE}# mine\n`);
    await click(dialog()!.querySelector<HTMLButtonElement>('[data-testid="edit-git-brick-save"]')!);
    await waitForPage(() => expect(dialog()).toBeNull());
    expect(useOverlayStore.getState().activeOverlay).toMatchObject({
      type: 'libraryUpdate', repo: 'github.com/ada/lib', to: FORK, version: 'eeeeeee', fork: true, editing: expect.any(Object),
    });
    act(() => useOverlayStore.getState().setActiveOverlay(null));
  });

  it('asks before a reload drops its changed code', async () => {
    await openDialog();
    const asks = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(asks()).toBe(false);
    await typeCode(`${CODE}# mine\n`);
    await waitForPage(() => expect(asks()).toBe(true));
  });

  it('asks before leaving the page drops its changed code: Cancel keeps the dialog and its code', async () => {
    const { router } = await openDialog();
    await typeCode(`${CODE}# mine\n`);
    const prompt = () =>
      [...document.querySelectorAll<HTMLElement>('.mantine-Modal-content')].find((it) =>
        it.textContent?.includes('Leave and discard the unsaved changes?')
      );
    const path = router.state.location.pathname;
    await act(async () => router.history.push('/elsewhere'));
    await waitForPage(() => expect(prompt()).toBeDefined());
    await click([...prompt()!.querySelectorAll('button')].find((it) => it.textContent === 'Cancel')!);
    await waitForPage(() => expect(prompt()).toBeUndefined());
    expect(router.state.location.pathname).toBe(path);
    expect(editor()!.value).toContain('# mine');
  });
});
