// @vitest-environment jsdom
// Make: the sidebar's and the rail's Make, N and the spotlight's Make… open its dialog, "Make
// a…", with its five choices, Dagboard first, the one made last remembered by the browser, ←/→
// between them, Enter going and Esc closing; a dagboard's Link Brick picker opens it on Link Brick,
// and its Logic Brick picker's New Logic Brick opens a new brick in a tab and empties its search. Go does each row of the issue's table, with an AI linked
// and a prompt, or blank: a dagboard built from the prompt as the home's prompt builds it, or the
// new dagboard; the new brick's editor, with the assistant's code from the prompt written into it,
// or empty; a Link Brick's with ui-core's template under the assistant's code, or the template alone;
// and, for an Input or a Viz Brick, the assistant's widget asked in its panel, or the docs
// on widget packages, with no Settings → Widgets, which Go names Widget docs, or, once this browser
// shows Settings → Widgets, the docs under it, named Install a widget. With no AI set up the prompt is disabled, Set up AI beside it comes back
// to the dialog, and Go is Start blank, which asks first on a page with unsaved changes, a new
// dagboard's too, and then starts blank. The conversion of a notebook or code is under the prompt.
import { act, forwardRef, useImperativeHandle, type PropsWithChildren } from 'react';
import { closeMakeDialog, MAKE_CHOICE_KEY, WIDGET_DOCS } from '@microquant/app-shell/make/make.ts';
import { LINK_BRICK_PROMPT } from '@microquant/contracts/assistant';
import useLayoutStore from '@microquant/ui-core/core/hooks/useLayoutStore.ts';
import useOverlayStore from '@microquant/ui-core/core/hooks/useOverlayStore.ts';
import { queryClient } from '@microquant/ui-core/core/utils/queryClient.tsx';
import { drawerShown, isWide, useRightDrawer } from '@microquant/ui-core/core/layouts/main-layout/drawers/drawer-store.ts';
import { newWidgetQuestion } from '@microquant/ui-core/dashboards/edit-mode/node/AskForWidget.tsx';
import { useBrickDraft } from '@microquant/ui-core/functions/brick-draft.ts';
import { PYTHON_TEMPLATE } from '@microquant/ui-core/functions/brick-language.ts';
import { LINK_BRICK_TEMPLATE } from '@microquant/ui-core/functions/link-brick.ts';
import { fromJson } from '@bufbuild/protobuf';
import { FunctionMetadataSchema } from '@microquant/contracts/shared/faasd';
import type { RuntimeHost } from '@microquant/monoserver/hosts';
import { notifications } from '@mantine/notifications';
import { AI_SOURCE_PART } from '@microquant/app-shell/link-ai.tsx';
import { Code, errorResponse } from '@microquant/api-core';
import { AI_KEY_ERROR_DOMAIN, AI_KEY_REFUSED } from '@microquant/contracts/assistant';
import { describe, expect, it, vi } from 'vitest';
import { WIDGETS_SETTINGS_KEY } from '../src/flags.ts';
import { APP_SHELL_SLOTS, FRAME_SHELL_SLOTS } from '../src/shell-slots.ts';
import { click, eventually, find, giveHosts, openApp, renderStrict, store } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';

// Vitest picks the node build of react-resizable-panels, which never lays its panels out, and the
// new dagboard's and the brick's pages fail without their sizes. The stand-ins show every panel.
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

// The brick's editor shows its code, with no Monaco to load in jsdom; the suggestion's is read-only
vi.mock('../src/monaco.ts', () => ({ monaco: {} }));
vi.mock('@monaco-editor/react', () => ({
  default: ({ value, options }: { value?: string; options?: { readOnly?: boolean } }) => (
    <pre data-editor={options?.readOnly ? 'suggestion' : 'code'}>{value}</pre>
  ),
  loader: { config: () => undefined },
}));

// jsdom's elements don't scroll, and the brick's page scrolls its console to the end
HTMLElement.prototype.scrollTo = () => undefined;

const KEY = 'sk-ant-api03-make-test-key-0123456789';
// Where backend-worker keeps it
const STORED = 'microquant.assistant.key';
const NEW_DAGBOARD = '/dagboards/_new';
const NEW_BRICK = '/bricks/_new';
const DOUBLE = 'def handle(x: float = 1) -> float:\n    return x * 2\n';

const dialog = () =>
  [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((it) => it.querySelector('.mantine-Modal-title')?.textContent === 'Make a…');
const opened = () => eventually(() => {
  expect(dialog(), "Make's dialog").toBeDefined();
  return dialog()!;
});
const closed = () => eventually(() => expect(dialog()).toBeUndefined());
const cards = () => [...(dialog()?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])];
const checked = () => cards().find((card) => card.getAttribute('aria-checked') === 'true')?.getAttribute('data-make');
const card = (kind: string) => cards().find((it) => it.getAttribute('data-make') === kind)!;
// What a card that can't start blank says it makes or opens
const mark = (kind: string) => card(kind).querySelector('[data-make-mark]')?.textContent;
const prompt = () => dialog()!.querySelector<HTMLTextAreaElement>('textarea')!;
const go = () => dialog()!.querySelector<HTMLButtonElement>('[data-testid="make-go"]')!;
const buttonIn = (element: HTMLElement, text: string) => [...element.querySelectorAll('button')].find((it) => it.textContent === text);
const editorCode = () => document.querySelector('pre[data-editor="code"]')?.textContent;

/** Opens the dialog with the sidebar's Make, or the rail's on a dagboard's or a brick's page. */
async function openMake() {
  await click(await find('[data-testid="sidebar-make"], [data-testid="sidebar-rail"] button[aria-label="Make"]'));
  return opened();
}

/** Presses `key` on `target`: false when the page took it. */
async function press(key: string, target: Element = document.activeElement ?? document.body, init: KeyboardEventInit = {}): Promise<boolean> {
  let unhandled = true;
  await act(async () => {
    unhandled = target.dispatchEvent(new KeyboardEvent('keydown', { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, bubbles: true, cancelable: true, ...init }));
  });
  return unhandled;
}

/** Types `value` into the prompt, which React controls. */
async function typeInto(textarea: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, value);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Make', () => {
  it('is in the sidebar and the rail, and opens the dialog: five choices, Dagboard first, each with its line', async () => {
    await openApp('/~');
    const make = await find('[data-testid="sidebar-make"]');
    expect(make.textContent).toBe('Make');
    expect(document.querySelector('[data-testid="sidebar"] [aria-label="More to make"]')).toBeNull();

    await openMake();
    expect(cards().map((it) => it.getAttribute('data-make'))).toEqual(['dagboard', 'logic', 'link', 'input', 'viz']);
    expect(cards().map((it) => it.querySelector('span')?.textContent)).toEqual(['Dagboard', 'Logic Brick', 'Link Brick', 'Input Brick', 'Viz Brick']);
    expect(card('link').textContent).toContain('Connect to an API, a file or a database');
    expect(checked()).toBe('dagboard');
    // Only the picked one is in the tab order
    expect(cards().map((it) => it.tabIndex)).toEqual([0, -1, -1, -1, -1]);
    await press('Escape');
    await closed();

    // The rail's, filled
    await click(await find('[data-testid="sidebar"] button[aria-label="Collapse the sidebar"]'));
    const railMake = await find('[data-testid="sidebar-rail"] button[aria-label="Make"]');
    expect(railMake.getAttribute('data-variant')).toBe('filled');
    await click(railMake);
    await opened();
  });

  it('remembers the choice made last on this browser, and reads one it can\'t as Dagboard', async () => {
    await openApp('/~');
    await openMake();
    await click(card('link'));
    expect(checked()).toBe('link');
    expect(JSON.parse(localStorage.getItem(MAKE_CHOICE_KEY)!)).toBe('link');
    await press('Escape');
    await closed();

    await openApp('/~');
    await openMake();
    expect(checked()).toBe('link');
    await press('Escape');
    await closed();

    localStorage.setItem(MAKE_CHOICE_KEY, JSON.stringify('spreadsheet'));
    await openApp('/~');
    await openMake();
    expect(checked()).toBe('dagboard');
  });

  it('moves between the choices with ←/→, round the row, goes with Enter, and closes with Esc', async () => {
    const { router } = await openApp('/~');
    await openMake();
    // With no AI linked, the focus starts on the picked choice
    await eventually(() => expect(document.activeElement).toBe(card('dagboard')));
    expect(await press('ArrowRight')).toBe(false);
    expect(checked()).toBe('logic');
    expect(document.activeElement).toBe(card('logic'));
    await press('ArrowLeft');
    await press('ArrowLeft');
    expect(checked()).toBe('viz');
    expect(document.activeElement).toBe(card('viz'));
    await press('ArrowRight');
    expect(checked()).toBe('dagboard');

    await press('Escape');
    await closed();
    expect(router.state.location.pathname).toBe('/~');

    await openMake();
    await eventually(() => expect(document.activeElement).toBe(card('dagboard')));
    expect(await press('Enter')).toBe(false);
    await closed();
    await eventually(() => expect(router.state.location.pathname).toBe(NEW_DAGBOARD));
  });

  // One test for each way, so that no test opens the dialog every way
  describe("opens with N, but not while the focus is in a field, and from the spotlight's Make…", () => {
    it('with N on the home, but not while the focus is in a field', async () => {
      await openApp('/~');
      await find('[data-testid="sidebar"]');
      const field = document.body.appendChild(document.createElement('input'));
      try {
        field.focus();
        await press('n', field);
        await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(dialog()).toBeUndefined();
      } finally {
        field.remove();
      }
      await press('n', document.body);
      await opened();
      await press('Escape');
      await closed();
    });

    it("with N on the rail's page too", async () => {
      await openApp(NEW_DAGBOARD);
      await find('[data-testid="sidebar-rail"]');
      await press('n', document.body);
      await opened();
      await press('Escape');
      await closed();
    });

    it("from the spotlight's Make…", async () => {
      await openApp(NEW_DAGBOARD);
      await click(await find('[data-testid="sidebar-rail"] button[aria-label="Search"]'));
      const action = await find('[data-testid="spotlight-edition-actions"] button');
      expect(action.textContent).toContain('Make…');
      await click(action);
      await opened();
    });
  });

  it("has the spotlight's Make… only while the search matches it, and the same slots in an AI client's frame", async () => {
    expect(APP_SHELL_SLOTS.spotlightActions?.map((it) => it.title)).toEqual(['Make…']);
    expect(FRAME_SHELL_SLOTS.spotlightActions).toBe(APP_SHELL_SLOTS.spotlightActions);
    expect(APP_SHELL_SLOTS.sidebarNew?.map((it) => it.title)).toEqual(['Convert a notebook or code']);

    await openApp('/~');
    await click(await find('[data-testid="sidebar"] button[aria-label="Search"]'));
    const input = await find<HTMLInputElement>('input[placeholder="Search..."]');
    await find('[data-testid="spotlight-edition-actions"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'prices');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await eventually(() => expect(document.querySelector('[data-testid="spotlight-edition-actions"]')).toBeNull());
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'MAK');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const actions = await find('[data-testid="spotlight-edition-actions"]');
    // Make… creates, so it's first and no category has a New button
    const first = await find('[data-testid="spotlight-category"]');
    expect(actions.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const labels = [...document.querySelectorAll('.mantine-Spotlight-content button')].map((it) => it.textContent ?? '');
    expect(labels.filter((it) => it.startsWith('New'))).toEqual([]);
  });

  it("opens on Link Brick from a dagboard's Link Brick picker, while the user has no Link Brick", async () => {
    // The last test's dialog is still open
    act(() => closeMakeDialog());
    await openApp(NEW_DAGBOARD);
    await click(await find('[data-tour="dagboard-add-floating"]'));
    await click(await find('[data-tour="dagboard-add-link"]'));
    const none = await find('[data-tour="link-bricks-none"]');
    expect(dialog()).toBeUndefined();
    await click(buttonIn(none, 'Make a Link Brick')!);
    await opened();
    expect(checked()).toBe('link');
    expect(JSON.parse(localStorage.getItem(MAKE_CHOICE_KEY)!)).toBe('link');
    await eventually(() => expect(document.querySelector('[data-tour="link-bricks-none"]')).toBeNull());
  });

  it("empties a dagboard's brick picker's search once New Logic Brick has opened the new brick in a tab, so the brick made there is found", async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await openApp(NEW_DAGBOARD);
    await click(await find('[data-tour="dagboard-add-floating"]'));
    await click(await find('[data-tour="dagboard-add-logic"]'));
    const search = () => document.querySelector<HTMLInputElement>('[data-tour="brick-picker-select"] input')!;
    await eventually(() => expect(search()).not.toBeNull());
    await click(search());
    const offer = await eventually(() => {
      const found = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((it) => it.textContent?.startsWith('New Logic Brick'));
      expect(found).toBeDefined();
      return found!;
    });
    await click(offer);
    await eventually(() => expect(open).toHaveBeenCalledWith(NEW_BRICK, '_blank'));
    await eventually(() => expect(search().value).toBe(''));
    open.mockRestore();
  });

  it('has the conversion of a notebook or code under its prompt, in place of the dialog', async () => {
    await openApp('/~');
    const made = await openMake();
    const convert = await eventually(() => {
      const found = buttonIn(made, 'Convert a notebook or code');
      expect(found).toBeDefined();
      return found!;
    });
    await click(convert);
    await closed();
    await eventually(() => expect(useOverlayStore.getState().activeOverlay).toMatchObject({ type: 'convertCode' }));
  });
});

describe('with no AI set up', () => {
  it('disables the prompt, with Set up AI beside it, and Go is Start blank, or Widget docs for Input and Viz Bricks, which their cards say', async () => {
    await openApp('/~');
    const made = await openMake();
    await eventually(() => expect(buttonIn(made, 'Set up AI')).toBeDefined());
    // Before one is picked, the cards that can't start blank say that they open the docs
    expect(['dagboard', 'logic', 'link', 'input', 'viz'].map(mark)).toEqual([undefined, undefined, undefined, 'Opens docs', 'Opens docs']);
    expect(prompt().disabled).toBe(true);
    expect(prompt().placeholder).toBe('A dagboard of…');
    expect(go().textContent).toBe('Start blank');

    await click(card('logic'));
    expect(prompt().placeholder).toBe('A brick that…');
    await click(card('link'));
    expect(prompt().placeholder).toBe('Connect to…');
    expect(go().textContent).toBe('Start blank');

    // The app's assistant makes widgets, so they're set up as the others are
    for (const [kind, placeholder] of [['input', 'A slider from 0 to 100, in steps of 5'], ['viz', 'A candlestick chart of the prices']] as const) {
      await click(card(kind));
      expect(prompt().disabled).toBe(true);
      expect(prompt().placeholder).toBe(placeholder);
      expect(buttonIn(made, 'Set up AI')).toBeDefined();
      // The docs are all it opens, so it says so, with their book
      expect(go().textContent).toBe('Widget docs');
      expect(go().querySelector('svg')).not.toBeNull();
    }
    const book = go().querySelector('svg')!.outerHTML;
    await click(card('dagboard'));
    // Start blank has its plus, not the docs' book
    expect(go().textContent).toBe('Start blank');
    expect(go().querySelector('svg')).not.toBeNull();
    expect(go().querySelector('svg')!.outerHTML).not.toBe(book);
  });

  it('opens Set up AI in place of the dialog, and comes back to it', async () => {
    await openApp('/~');
    const made = await openMake();
    await click(await eventually(() => buttonIn(made, 'Set up AI')!));
    await closed();
    const linkAi = await eventually(() => {
      const found = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
        (it) => it.querySelector('.mantine-Modal-title')?.textContent === 'Set up AI',
      );
      expect(found, 'the Set up AI dialog').toBeDefined();
      return found!;
    });
    await click(buttonIn(linkAi, 'Not now')!);
    await opened();
  });

  // One test for each choice, so that no test makes them all
  describe('starts blank', () => {
    it('the new dagboard', async () => {
      const { router } = await openApp('/~');

      await openMake();
      await click(go());
      await closed();
      await eventually(() => expect(router.state.location.pathname).toBe(NEW_DAGBOARD));
    });

    it("the editor, from a new dagboard's rail", async () => {
      const { router } = await openApp(NEW_DAGBOARD);

      await openMake();
      await click(card('logic'));
      await click(go());
      await eventually(() => expect(router.state.location.pathname).toBe(NEW_BRICK));
      await eventually(() => expect(editorCode()).toBe(PYTHON_TEMPLATE));
      expect(router.state.location.search).toEqual({});
    });

    it("the editor with a Link Brick's template, and a Logic Brick from the Link Brick's page with its own", async () => {
      const { router } = await openApp('/~');
      await openMake();
      await click(card('link'));
      await click(go());
      await eventually(() => expect(router.state.location.pathname).toBe(NEW_BRICK));
      // The URL names the kind, so a reload keeps the template
      expect(router.state.location.search).toEqual({ kind: 'link' });
      await eventually(() => expect(editorCode()).toBe(LINK_BRICK_TEMPLATE));
      expect(LINK_BRICK_TEMPLATE).toContain("brick_kind = 'link'");

      // And a Logic Brick from the Link Brick's page, which starts from its own template
      await openMake();
      await click(card('logic'));
      await click(go());
      await eventually(() => expect(router.state.location.search).toEqual({}));
      await eventually(() => expect(editorCode()).toBe(PYTHON_TEMPLATE));
    });

    it("the widget-package docs, from a Link Brick's page", async () => {
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      const { router } = await openApp(`${NEW_BRICK}?kind=link`);
      await eventually(() => expect(editorCode()).toBe(LINK_BRICK_TEMPLATE));

      for (const kind of ['input', 'viz']) {
        act(() => useOverlayStore.setState({ activeOverlay: null }));
        await openMake();
        await click(card(kind));
        await click(go());
        await closed();
        // The docs on widget packages, the site's page, in a tab of their own, and no Settings in this one
        await eventually(() => expect(open).toHaveBeenLastCalledWith('/docs/widgets/', '_blank', 'noopener'));
        expect(useOverlayStore.getState().activeOverlay).toBeNull();
        expect(router.state.location.pathname).toBe(NEW_BRICK);
      }
      expect(WIDGET_DOCS).toBe('widgets');
      expect(open).toHaveBeenCalledTimes(2);
    });
  });

  it('installs a widget once this browser shows Settings → Widgets: the docs, and Settings → Widgets over them', async () => {
    localStorage.setItem(WIDGETS_SETTINGS_KEY, 'on');
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await openApp('/~');
    for (const kind of ['input', 'viz']) {
      act(() => useOverlayStore.setState({ activeOverlay: null }));
      await openMake();
      await click(card(kind));
      expect(mark(kind)).toBe('Install a widget');
      expect(go().textContent).toBe('Install a widget');
      expect(go().querySelector('svg')).toBeNull();
      await click(go());
      await closed();
      await eventually(() => expect(open).toHaveBeenLastCalledWith('/docs/widgets/', '_blank', 'noopener'));
      await eventually(() => expect(useOverlayStore.getState().activeOverlay).toMatchObject({ type: 'settings', section: 'widgets' }));
    }
  });

  it("asks before Start blank leaves a new dagboard's unsaved changes: Cancel keeps them, Discard changes empties it on its own page", async () => {
    const { router } = await openApp(NEW_DAGBOARD);
    await click(await find('[data-tour="dagboard-add-floating"]'));
    await click(await find('[data-tour="dagboard-add-input"]'));
    await click(await find('[data-tour="input-widget-card-text-input"]'));
    await click(await find('[data-tour="node-editor-save-button"]'));
    await find('[data-tour="save-dashboard-button"]');
    const leaving = () =>
      [...document.querySelectorAll<HTMLElement>('.mantine-Modal-content')].find((it) => it.textContent?.includes('Leave and discard the unsaved changes?'));
    const startBlank = async () => {
      await openMake();
      await click(card('dagboard'));
      await click(go());
      await eventually(() => expect(leaving()).toBeDefined());
    };

    await startBlank();
    await click(buttonIn(leaving()!, 'Cancel')!);
    await eventually(() => expect(leaving()).toBeUndefined());
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(document.querySelector('[data-tour="save-dashboard-button"]')).not.toBeNull();

    await startBlank();
    await click(buttonIn(leaving()!, 'Discard changes')!);
    await eventually(() => expect(document.querySelector('[data-tour="save-dashboard-button"]')).toBeNull());
    await find('[data-tour="dagboard-empty"]');
    expect(router.state.location.pathname).toBe(NEW_DAGBOARD);
  });

  it("starts a new brick from its URL's kind, as a reload or a link opens it, and a Logic Brick for a kind it doesn't know, which leaves the address", async () => {
    const { router } = await openApp(`${NEW_BRICK}?kind=link`);
    expect(router.state.location.search).toEqual({ kind: 'link' });
    await eventually(() => expect(editorCode()).toBe(LINK_BRICK_TEMPLATE));

    const unknown = await openApp(`${NEW_BRICK}?kind=widget`);
    await eventually(() => expect(editorCode()).toBe(PYTHON_TEMPLATE));
    expect(document.body.textContent).not.toContain('Something went wrong');
    await eventually(() => expect(unknown.router.state.location.searchStr).toBe(''));
  });
});

describe("a new Link Brick's inputs", () => {
  // A host that reads a brick's inputs from its code's `def handle(...)`, each a string, as Python would
  const inputsOf = (code: string) =>
    (/^def handle\(([^)]*)\)/m.exec(code)?.[1] ?? '')
      .split(',')
      .map((arg) => arg.split(/[:=]/)[0]!.trim())
      .filter(Boolean);
  const host: RuntimeHost = {
    workerLimit: 1,
    compute: () => Promise.reject(new Error('no brick runs here')),
    computeTmpFn: () => Promise.reject(new Error('no brick runs here')),
    extractTmpFnMetadata: async ({ code }) =>
      fromJson(FunctionMetadataSchema, {
        inputs: inputsOf(code).map((name) => ({ name, spec: { dataType: { scalar: 'STRING' } } })),
      }),
    validateSyntax: async () => undefined,
  };
  // The Inputs panel's fields, by their labels' names, such as `base` for "base: str (scalar)"
  const inputs = () => [...document.querySelectorAll('label')].map((label) => /^(\w+): /.exec(label.textContent ?? '')?.[1]).filter(Boolean);

  it("shows the template's inputs once the editor has loaded, by Make and on a reload, in StrictMode as the app renders", async () => {
    giveHosts(new Map([['_root.lib/pyodide', host]]));
    renderStrict();
    expect(inputsOf(LINK_BRICK_TEMPLATE)).toEqual(['base']);
    expect(inputsOf(PYTHON_TEMPLATE)).toEqual(['n']);

    const { router } = await openApp('/~');
    await openMake();
    await click(card('link'));
    await click(go());
    await eventually(() => expect(router.state.location.search).toEqual({ kind: 'link' }));
    await eventually(() => expect(editorCode()).toBe(LINK_BRICK_TEMPLATE));
    await eventually(() => expect(inputs()).toEqual(['base']));
    // And the page's title says what it is
    expect(document.body.textContent).toContain('Untitled Link Brick');

    await openApp(`${NEW_BRICK}?kind=link`);
    await eventually(() => expect(editorCode()).toBe(LINK_BRICK_TEMPLATE));
    await eventually(() => expect(inputs()).toEqual(['base']));
  });
});

describe("a new brick's page, before it's saved", () => {
  // The sidebar's Search, as the user opens it
  const openSearch = async () =>
    click(await eventually(() => {
      const found = [...document.querySelectorAll<HTMLElement>('nav a, nav button')].find((element) => (element.getAttribute('aria-label') ?? element.textContent ?? '').trim() === 'Search');
      expect(found, 'Search').toBeDefined();
      return found!;
    }));

  it("is named by its URL's kind and searches its kind's bricks, with the results contextual", async () => {
    const { backend } = await openApp('/~');
    await backend.settingsRepository.saveUserSettings('_root', '_private', { siteAppearance: { styles: { spotlightResults: 'contextual' } } });
    queryClient.clear();

    await openApp(`${NEW_BRICK}?kind=link`);
    await eventually(() => expect(editorCode()).toBe(LINK_BRICK_TEMPLATE));
    expect(document.body.textContent).toContain('Untitled Link Brick');
    await openSearch();
    await eventually(() => expect(useLayoutStore.getState().spotlightSearchType).toBe('links'));

    await openApp(NEW_BRICK);
    await eventually(() => expect(editorCode()).toBe(PYTHON_TEMPLATE));
    expect(document.body.textContent).toContain('Untitled Logic Brick');
    await openSearch();
    await eventually(() => expect(useLayoutStore.getState().spotlightSearchType).toBe('functions'));
  });
});

describe('with an AI linked', () => {
  it("builds a dagboard from the prompt, as the home's prompt does, with Enter, and leaves Shift+Enter's new line", async () => {
    sessionStorage.setItem(STORED, KEY);
    const { backend, router } = await openApp('/~');
    const createThread = vi.spyOn(backend.assistant, 'createThread');
    // The answer never comes, so the vendor isn't called
    const ask = vi.spyOn(backend.assistant, 'ask').mockReturnValue(new Promise(() => {}));
    const made = await openMake();
    await eventually(() => expect(prompt().disabled).toBe(false));
    expect(buttonIn(made, 'Set up AI')).toBeUndefined();
    await eventually(() => expect(document.activeElement).toBe(prompt()));
    // ←/→ move between the choices while the prompt is empty
    await press('ArrowRight', prompt());
    expect(checked()).toBe('logic');
    await press('ArrowLeft', prompt());
    expect(checked()).toBe('dagboard');

    await typeInto(prompt(), 'A stock’s prices with their moving average');
    expect(go().textContent).toBe('Go');
    // The arrows stay in the text once there is some
    expect(await press('ArrowLeft', prompt())).toBe(true);
    expect(checked()).toBe('dagboard');
    expect(await press('Enter', prompt(), { shiftKey: true })).toBe(true);
    // The Enter that confirms an input method's word, as Safari sends it after the composition ends
    expect(await press('Enter', prompt(), { keyCode: 229 })).toBe(true);
    expect(dialog()).toBeDefined();

    expect(await press('Enter', prompt())).toBe(false);
    await closed();
    await eventually(() => expect(router.state.location.pathname).toBe(NEW_DAGBOARD));
    await eventually(() => expect(drawerShown(useRightDrawer.getState(), isWide())).toBe(true));
    await eventually(() => expect(ask).toHaveBeenCalled());
    expect(createThread.mock.calls).toEqual([['A stock’s prices with their moving average']]);
  });

  it('asks the assistant for an Input or a Viz Brick in its panel, and opens the widget docs without a prompt', async () => {
    sessionStorage.setItem(STORED, KEY);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { backend, router } = await openApp('/~');
    const createThread = vi.spyOn(backend.assistant, 'createThread');
    // The answer never comes, so the vendor isn't called
    vi.spyOn(backend.assistant, 'ask').mockReturnValue(new Promise(() => {}));

    for (const [kind, brick] of [['input', 'Input Brick'], ['viz', 'Viz Brick']] as const) {
      act(() => useRightDrawer.getState().close());
      const made = await openMake();
      await click(card(kind));
      await eventually(() => expect(prompt().disabled).toBe(false));
      expect(buttonIn(made, 'Set up AI')).toBeUndefined();
      // With an AI, the assistant makes them from a prompt, which their cards say
      expect(mark(kind)).toBe('From a prompt');
      expect(mark('dagboard')).toBeUndefined();
      expect(go().textContent).toBe('Widget docs');
      await typeInto(prompt(), 'a slider of the year');
      expect(go().textContent).toBe('Go');
      expect(go().querySelector('svg')).toBeNull();
      await click(go());
      await closed();
      await eventually(() => expect(createThread).toHaveBeenLastCalledWith(newWidgetQuestion(kind === 'input' ? 'input' : 'visualization', 'a slider of the year')));
      expect(createThread.mock.lastCall![0]).toContain(`Make a new ${brick} with create_widget: a slider of the year`);
      await eventually(() => expect(drawerShown(useRightDrawer.getState(), isWide())).toBe(true));
      expect(router.state.location.pathname).toBe('/~');
    }
    expect(open).not.toHaveBeenCalled();

    // Without a prompt, the docs, as before
    act(() => useOverlayStore.setState({ activeOverlay: null }));
    await openMake();
    await click(card('viz'));
    await click(go());
    await closed();
    await eventually(() => expect(open).toHaveBeenLastCalledWith('/docs/widgets/', '_blank', 'noopener'));
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
    expect(createThread).toHaveBeenCalledTimes(2);
  });

  it("opens the editor with the assistant's code written into it, for a Logic Brick and a Link Brick", async () => {
    sessionStorage.setItem(STORED, KEY);
    let answer: (code: { code: string }) => void = () => undefined;
    // The assistant's code comes once the test gives it
    const opening = async () => {
      const app = await openApp('/~');
      const suggestCode = vi.spyOn(app.backend.assistant, 'suggestCode').mockImplementation(() => new Promise((resolve) => (answer = resolve)));
      return { ...app, suggestCode };
    };
    let { router, suggestCode } = await opening();

    await openMake();
    await click(card('logic'));
    await eventually(() => expect(prompt().disabled).toBe(false));
    await typeInto(prompt(), 'doubles a float');
    await click(go());
    await eventually(() => expect(router.state.location.pathname).toBe(NEW_BRICK));
    await eventually(() => expect(suggestCode).toHaveBeenCalledOnce());
    expect(suggestCode.mock.calls[0]![0]).toBe('doubles a float');
    // The suggestion's panel shows what was asked while the assistant writes
    await eventually(() => expect(document.body.textContent).toContain('Prompt:doubles a float'));
    await act(async () => answer({ code: DOUBLE }));
    await eventually(() => expect(editorCode()).toBe(DOUBLE));
    await eventually(() => expect(document.body.textContent).not.toContain('Prompt:doubles a float'));

    ({ router, suggestCode } = await opening());
    await openMake();
    await click(card('link'));
    await eventually(() => expect(prompt().disabled).toBe(false));
    await typeInto(prompt(), 'Connect to the Frankfurter API’s daily rates');
    await click(go());
    await eventually(() => expect(router.state.location.pathname).toBe(NEW_BRICK));
    expect(router.state.location.search).toEqual({ kind: 'link' });
    await eventually(() => expect(suggestCode).toHaveBeenCalledOnce());
    const asked = suggestCode.mock.calls[0]![0];
    // The start the single-user assistant knows, which gives it the Link Bricks instructions
    expect(asked.startsWith(LINK_BRICK_PROMPT)).toBe(true);
    expect(asked).toMatch(/^A Link Brick: a brick that is a client of an API, a file or a database/);
    expect(asked).toContain("`brick_kind = 'link'`");
    expect(asked).toMatch(/Connect to the Frankfurter API’s daily rates$/);
    // The template until the assistant's code comes
    await eventually(() => expect(editorCode()).toBe(LINK_BRICK_TEMPLATE));
    // Code without its kind gets the template's, so it saves as a Link Brick
    await act(async () => answer({ code: DOUBLE }));
    await eventually(() => expect(editorCode()).toBe(`${DOUBLE}\nbrick_kind = 'link'\n`));

    // A reload starts from the template again, with no draft left to ask the assistant again
    expect(useBrickDraft.getState().draft).toBeUndefined();
    ({ router } = await openApp(router.state.location.href));
    expect(router.state.location.search).toEqual({ kind: 'link' });
    await eventually(() => expect(editorCode()).toBe(LINK_BRICK_TEMPLATE));
    expect(document.body.textContent).not.toContain('Prompt:');
  });

  it("says why it couldn't write the code, as the monoserver writes it for people, and opens Settings → AI for a refused key", async () => {
    sessionStorage.setItem(STORED, KEY);
    const show = vi.spyOn(notifications, 'show').mockReturnValue('');
    const REFUSED = 'The AI vendor refused the key. Check it, or set another.';
    const LIMITED = "The AI vendor's rate limit was reached. Try again in a moment.";
    const writing = async (rejection: unknown) => {
      const app = await openApp('/~');
      vi.spyOn(app.backend.assistant, 'suggestCode').mockRejectedValue(rejection);
      await openMake();
      await click(card('logic'));
      await eventually(() => expect(prompt().disabled).toBe(false));
      await typeInto(prompt(), 'doubles a float');
      await click(go());
    };
    const shown = () => show.mock.calls.map(([{ title, message }]) => [title, message]);

    await writing(errorResponse({
      code: Code.UNAUTHENTICATED, message: REFUSED,
      details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: AI_KEY_REFUSED, domain: AI_KEY_ERROR_DOMAIN, metadata: {} }],
    }));
    await eventually(() => expect(shown()).toEqual([["Error: Couldn't write the code", REFUSED]]));
    await eventually(() => expect(useOverlayStore.getState().activeOverlay).toEqual({ type: 'settings', section: AI_SOURCE_PART }));

    act(() => useOverlayStore.setState({ activeOverlay: null }));
    await writing(errorResponse({ code: Code.RESOURCE_EXHAUSTED, message: LIMITED, details: [] }));
    await eventually(() => expect(shown()).toEqual([["Error: Couldn't write the code", REFUSED], ["Error: Couldn't write the code", LIMITED]]));
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
    show.mockRestore();
  });

  it("sends the brick editor's Suggest code prompt only while no suggestion runs, so answers can't land out of order", async () => {
    sessionStorage.setItem(STORED, KEY);
    const { backend, router } = await openApp('/~');
    const answers: ((code: { code: string }) => void)[] = [];
    const suggestCode = vi
      .spyOn(backend.assistant, 'suggestCode')
      .mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    await openMake();
    await click(card('logic'));
    await eventually(() => expect(prompt().disabled).toBe(false));
    await typeInto(prompt(), 'doubles a float');
    await click(go());
    await eventually(() => expect(router.state.location.pathname).toBe(NEW_BRICK));
    await eventually(() => expect(suggestCode).toHaveBeenCalledOnce());

    // The panel's own prompt, while the assistant writes
    const panelPrompt = await find<HTMLInputElement>('input[data-tour="function-ai-code-prompt"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(panelPrompt, 'triples a float');
      panelPrompt.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(await press('Enter', panelPrompt)).toBe(true);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(suggestCode).toHaveBeenCalledOnce();

    await act(async () => answers[0]!({ code: DOUBLE }));
    await eventually(() => expect(editorCode()).toBe(DOUBLE));
    expect(suggestCode).toHaveBeenCalledOnce();
  });

  it("drops the assistant's code when the page has moved to another brick before it comes", async () => {
    sessionStorage.setItem(STORED, KEY);
    const TIMES21 = 'def handle(x: float = 2) -> float:\n    return x * 21\n';
    await openApp('/~');
    await store.save({
      type: 'mq.faasd.FunctionInfo',
      id: 'times21',
      object: { '@type': 'mq.faasd.FunctionInfo', metadata: { doc: 'The times21 brick', kind: '' }, code: TIMES21 },
    });
    const { backend, router } = await openApp('/~');
    const answers: ((code: { code: string }) => void)[] = [];
    const suggestCode = vi
      .spyOn(backend.assistant, 'suggestCode')
      .mockImplementation(() => new Promise((resolve) => answers.push(resolve)));

    for (const kind of ['logic', 'link']) {
      await openMake();
      await click(card(kind));
      await eventually(() => expect(prompt().disabled).toBe(false));
      await typeInto(prompt(), 'doubles a float');
      await click(go());
      await eventually(() => expect(router.state.location.pathname).toBe(NEW_BRICK));
      await eventually(() => expect(suggestCode).toHaveBeenCalledTimes(answers.length || 1));
      await eventually(() => expect(document.body.textContent).toContain('Suggested Code'));

      // The user opens a saved brick while the assistant writes
      await act(async () => router.history.push('/bricks/times21'));
      await eventually(() => expect(editorCode()).toBe(TIMES21));
      // Its page has no suggestion of the new brick's
      expect(document.body.textContent).not.toContain('Suggested Code');
      await act(async () => answers.at(-1)!({ code: DOUBLE }));
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(router.state.location.pathname).toBe('/bricks/times21');
      expect(editorCode()).toBe(TIMES21);
      expect(document.body.textContent).not.toContain('Suggested Code');
    }
    expect(suggestCode).toHaveBeenCalledTimes(2);
  });

  it("asks Suggest code for a Link Brick's code in its editor, new or saved, and Apply Code keeps its brick_kind", async () => {
    sessionStorage.setItem(STORED, KEY);
    const RATES = `${LINK_BRICK_TEMPLATE.replace("\n\nbrick_kind = 'link'\n", '\n')}`;
    expect(RATES).not.toContain('brick_kind');
    await openApp('/~');
    await store.save({
      type: 'mq.faasd.FunctionInfo',
      id: 'rates',
      object: { '@type': 'mq.faasd.FunctionInfo', metadata: { doc: 'The rates brick', kind: 'link' }, code: LINK_BRICK_TEMPLATE },
    });

    for (const path of [`${NEW_BRICK}?kind=link`, '/bricks/rates']) {
      const { backend } = await openApp(path);
      const suggestCode = vi.spyOn(backend.assistant, 'suggestCode').mockResolvedValue({ code: RATES });
      await eventually(() => expect(editorCode()).toBe(LINK_BRICK_TEMPLATE));
      await click(await find('[data-tour="function-ai-code"]'));
      const panelPrompt = await find<HTMLInputElement>('input[data-tour="function-ai-code-prompt"]');
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(panelPrompt, 'the rates in dollars');
        panelPrompt.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await press('Enter', panelPrompt);
      // Asked with the start that gives the assistant the Link Bricks instructions
      await eventually(() => expect(suggestCode.mock.calls.map(([asked]) => asked)).toEqual([`${LINK_BRICK_PROMPT}the rates in dollars`]));
      const suggested = `${RATES.trimEnd()}\n\nbrick_kind = 'link'\n`;
      await eventually(() => expect(document.querySelector('pre[data-editor="suggestion"]')?.textContent).toBe(suggested));
      // The caption is the user's prompt
      expect(document.body.textContent).toContain('Prompt:the rates in dollars');
      const apply = [...document.querySelectorAll('button')].find((it) => it.textContent === 'Apply Code')!;
      await click(apply);
      await eventually(() => expect(editorCode()).toBe(suggested));
    }
  });
});
