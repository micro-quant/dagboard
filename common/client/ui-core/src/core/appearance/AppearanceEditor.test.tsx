// @vitest-environment jsdom
// jsdom provides the browser globals that React and Mantine read.
import { act, forwardRef, StrictMode } from 'react';
import { AppShell, MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { ModalsProvider } from '@mantine/modals';
import { modals } from '@microquant/ui-kit/core/common/modals/types/ContextModals.tsx';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ShellSlotsProvider,
  type ShellSlots,
} from '../layouts/main-layout/ShellSlots.tsx';
import { useSettingsLeaveStore } from '../user-settings/settings-leave.ts';
import { createMutationStore } from '../utils/createMutationStore.ts';
import { useAppearanceEditorStore } from './appearance-editor.ts';
import type { DefaultAppearance } from './Appearance.types.ts';
import { AppearanceEditor } from './AppearanceEditor.tsx';
import { AppearanceContext } from './AppearanceProvider.tsx';
import { defaultValuesOf } from './default-values.ts';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

// The editor's notices, which no notifications provider shows here
const notices = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('@microquant/ui-kit/core/utils/notification-utils.tsx', () => ({
  notifyError: notices.error,
  notifySuccess: notices.success,
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// An edition's appearance, with a setting of each kind the panel shows here
const DEFAULTS: DefaultAppearance = {
  fields: [
    {
      label: 'Name',
      name: 'name',
      type: 'str',
      container: 'scalar',
      validation: '^.+$',
      defaultValue: 'Edition',
      section: 'Branding',
      template: { 'branding.name': '$val' },
    },
    {
      label: 'Primary Color',
      name: 'primaryColor',
      type: 'color',
      container: 'scalar',
      validation: undefined,
      defaultValue: '#228be6',
      section: 'Colors',
      template: { 'theme.colors.customPrimary': 'normalColorPalette($val)' },
    },
    {
      label: 'Show Borders',
      name: 'showBorders',
      type: 'bool',
      container: 'scalar',
      validation: undefined,
      defaultValue: true,
      section: 'Borders',
      template: { 'theme.other.showBorders': '$val' },
    },
  ],
  branding: {
    name: 'Edition',
    title: 'Edition',
    logo: { light: '/light.svg', dark: '/dark.svg' },
  },
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // The panel's scroll area watches its size
  globalThis.ResizeObserver = vi.fn(
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  ) as unknown as typeof ResizeObserver;
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

// The editor where Settings' Appearance shows it, in place of its own settings while it's open
function AppearanceSection() {
  const editing = useAppearanceEditorStore((state) => state.editing);
  return editing ? <AppearanceEditor /> : <p>Appearance&apos;s settings</p>;
}

async function renderPanel(
  slots: ShellSlots,
  stored = defaultValuesOf(DEFAULTS.fields),
  deleteAppearance = async () => defaultValuesOf(DEFAULTS.fields),
  // In Appearance's place, under React's StrictMode, as the app's development server renders it
  { strict = false }: { strict?: boolean } = {}
) {
  const store = createMutationStore(
    stored,
    async (state) => state,
    deleteAppearance
  );

  const panel = (
    <MantineProvider stylesTransform={emotionTransform}>
      <MantineEmotionProvider>
        <ShellSlotsProvider slots={slots}>
          <AppearanceContext.Provider
            value={{ store, defaults: DEFAULTS, reload: () => {} }}
          >
            <ModalsProvider modals={modals}>
              <AppShell>
                {strict ? <AppearanceSection /> : <AppearanceEditor />}
              </AppShell>
            </ModalsProvider>
          </AppearanceContext.Provider>
        </ShellSlotsProvider>
      </MantineEmotionProvider>
    </MantineProvider>
  );
  await act(async () =>
    root.render(strict ? <StrictMode>{panel}</StrictMode> : panel)
  );
  return store;
}

// The form's fields. The logo pickers' file inputs are hidden behind their buttons.
const fields = () => [
  ...container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'input:not([type="hidden"]):not([type="file"]), textarea'
  ),
];

describe("the appearance's editor, in Settings", () => {
  it('is read-only when the edition says nothing about editing', async () => {
    await renderPanel({});

    expect(fields().length).toBeGreaterThan(0);
    expect(fields().every((field) => field.disabled)).toBe(true);
  });

  it('can be edited when the edition allows it', async () => {
    await renderPanel({ useCanEditAppearance: () => true });

    expect(fields().length).toBeGreaterThan(0);
    expect(fields().some((field) => field.disabled)).toBe(false);
  });

  it('is read-only when the edition says it cannot be edited', async () => {
    await renderPanel({ useCanEditAppearance: () => false });

    expect(fields().every((field) => field.disabled)).toBe(true);
  });

  it('offers no reset to a user who cannot edit the appearance', async () => {
    await renderPanel(
      { useCanEditAppearance: () => false },
      { ...defaultValuesOf(DEFAULTS.fields), primaryColor: '#ff0000' }
    );

    const revert = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Reset to defaults'
    )!;
    expect(revert.disabled).toBe(true);
  });
});

describe("the appearance's reset", () => {
  it('asks to reset the appearance, with no mention of an org', async () => {
    await renderPanel(
      { useCanEditAppearance: () => true },
      { ...defaultValuesOf(DEFAULTS.fields), primaryColor: '#ff0000' }
    );

    const revert = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Reset to defaults'
    )!;
    expect(revert.disabled).toBe(false);
    act(() => revert.click());

    // The dialog opens in a portal, with a transition
    const dialog = await vi.waitFor(() => {
      const found = document.querySelector('[role="dialog"]');
      expect(found).not.toBeNull();
      return found!;
    });
    expect(dialog.querySelector('h2')?.textContent).toBe(
      'Reset the appearance'
    );
    expect(dialog.textContent).toContain('Deletes the saved appearance');
    expect(dialog.textContent?.toLowerCase()).not.toContain('org');
  });

  it('shows the defaults in every field once the appearance is reset', async () => {
    const store = await renderPanel(
      { useCanEditAppearance: () => true },
      { ...defaultValuesOf(DEFAULTS.fields), primaryColor: '#ff0000' }
    );
    expect(fields().map((field) => field.value)).toContain('#ff0000');

    await act(() => store.getState().delete());

    const values = fields().map((field) => field.value);
    expect(values).toContain('#228be6');
    expect(values).not.toContain('#ff0000');
  });

  it('says so once the reset is done, with the focus in the editor as its form shows the defaults', async () => {
    await renderPanel(
      { useCanEditAppearance: () => true },
      { ...defaultValuesOf(DEFAULTS.fields), primaryColor: '#ff0000' }
    );
    const revert = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Reset to defaults'
    )!;
    revert.focus();
    act(() => revert.click());
    const input = await vi.waitFor(() => {
      const found = document.querySelector<HTMLInputElement>(
        '[role="dialog"] input'
      );
      expect(found).not.toBeNull();
      return found!;
    });
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!.call(input, 'Delete');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => input.form!.requestSubmit());

    await vi.waitFor(() =>
      expect(notices.success).toHaveBeenCalledWith(
        'Appearance reset to the defaults'
      )
    );
    // The form remounts with the defaults, and its first field takes the focus, not the page
    await vi.waitFor(() => {
      expect(fields().map((field) => field.value)).toContain('#228be6');
      expect(container.contains(document.activeElement)).toBe(true);
    });
  });
});

describe("leaving the appearance's editor", () => {
  it('leaves at once without changes, and asks first with changes, which it discards', async () => {
    useAppearanceEditorStore.setState({ editing: true });
    await renderPanel({ useCanEditAppearance: () => true });
    const back = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Appearance'
    )!;
    // Settings' close and another section go through the editor's guard
    const go = vi.fn();
    act(() => useSettingsLeaveStore.getState().leave!(go));
    expect(go).toHaveBeenCalledTimes(1);

    // A change, which the app shows at once
    const name = fields().find((field) => field.value === 'Edition')!;
    act(() => {
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!;
      setValue.call(name, 'Mine');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await vi.waitFor(() =>
      expect(fields().find((field) => field.value === 'Mine')).toBeDefined()
    );

    // Back asks first
    act(() => back.click());
    const dialog = await vi.waitFor(() => {
      const found = document.querySelector('[role="dialog"]');
      expect(found?.textContent).toContain('unsaved changes');
      return found!;
    });
    const discard = [...dialog.querySelectorAll('button')].find(
      (button) => button.textContent === 'Discard changes'
    )!;
    act(() => discard.click());
    // Discarded, and back at Appearance's own settings
    await vi.waitFor(() =>
      expect(useAppearanceEditorStore.getState().editing).toBe(false)
    );
  });

  it('keeps no changes once it closes with Settings, and opens at Appearance next time', async () => {
    useAppearanceEditorStore.setState({ editing: true });
    await renderPanel({ useCanEditAppearance: () => true });
    expect(useSettingsLeaveStore.getState().leave).toBeDefined();

    act(() => root.unmount());
    root = createRoot(container);
    expect(useSettingsLeaveStore.getState().leave).toBeUndefined();
    expect(useAppearanceEditorStore.getState().editing).toBe(false);
  });
});

describe("the appearance's reset, where it fails", () => {
  it('says so when the reset fails', async () => {
    await renderPanel(
      { useCanEditAppearance: () => true },
      { ...defaultValuesOf(DEFAULTS.fields), primaryColor: '#ff0000' },
      () => Promise.reject(new Error('permission denied'))
    );
    const revert = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Reset to defaults'
    )!;
    act(() => revert.click());
    const input = await vi.waitFor(() => {
      const found = document.querySelector<HTMLInputElement>(
        '[role="dialog"] input'
      );
      expect(found).not.toBeNull();
      return found!;
    });

    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!.call(input, 'Delete');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => input.form!.requestSubmit());

    await vi.waitFor(() =>
      expect(notices.error).toHaveBeenCalledWith(
        "Couldn't reset the appearance",
        'Try again.'
      )
    );
  });
});

describe("the appearance's editor, under React's StrictMode", () => {
  const editor = () =>
    container.querySelector('[data-testid="appearance-editor"]');

  it('stays open as it opens, though StrictMode runs its cleanup once on mount', async () => {
    useAppearanceEditorStore.setState({ editing: true });
    await renderPanel(
      { useCanEditAppearance: () => true },
      undefined,
      undefined,
      { strict: true }
    );

    expect(useAppearanceEditorStore.getState().editing).toBe(true);
    expect(editor()).not.toBeNull();
    expect(container.textContent).not.toContain("Appearance's settings");
    expect(useSettingsLeaveStore.getState().leave).toBeDefined();
  });

  it('still keeps no changes once it closes with Settings, and opens at Appearance next time', async () => {
    useAppearanceEditorStore.setState({ editing: true });
    const store = await renderPanel(
      { useCanEditAppearance: () => true },
      undefined,
      undefined,
      { strict: true }
    );
    act(() =>
      store.getState().update((state) => ({ ...state, name: 'Mine' }))
    );
    expect(store.getState().isDirty).toBe(true);

    act(() => root.unmount());
    root = createRoot(container);
    expect(useAppearanceEditorStore.getState().editing).toBe(false);
    expect(store.getState().isDirty).toBe(false);
    expect(store.getState().state).toStrictEqual(
      defaultValuesOf(DEFAULTS.fields)
    );
    expect(useSettingsLeaveStore.getState().leave).toBeUndefined();
  });
});
