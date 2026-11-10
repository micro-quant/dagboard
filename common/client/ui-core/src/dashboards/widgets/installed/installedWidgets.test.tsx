// @vitest-environment jsdom
// The outside widget packages installed over a fake backend: the registry's widgets,
// the live registry, the provider that lists them, the selectors marking each widget's source, and
// the Settings dialog's Widgets section, which installs no package file the user picks and
// removes one, and keeps the sources packages may come from, with Install from npm once npm's
// registry is one, or hides both for a backend that hides the sources, and the publishers
// packages may come from, with the repo and commit a package's provenance names, linked, and the
// packages from npm without it noted as not verified, sources and publishers the user
// can't change, as an org's, with the source a package installs from picked, and the
// edition's part of the section from its shell slot,
// and Install from npm's check of a package, with the scan of its code, before the user installs it.
// The workspace's own widgets, which the assistant makes, and the selectors' row
// that asks it for one.
import { act, forwardRef, type ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type {
  AllowedPublisher,
  AllowedPublishers,
  CheckedPackage,
  CodeReviewFile,
  CodeScan,
  InstalledWidget,
  ListedPackageSource,
  PackageSource,
  PackageSources,
  Widgets,
} from '@microquant/api-core';
import { NPM_REGISTRY } from '@microquant/contracts/widget-packages';
import type {
  ManifestWidget,
  WidgetPackage,
} from '@microquant/contracts/widgets';
import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import useAiChatStore from '../../../core/ai-assistant/store/useAiChatStore.ts';
import { BackendProvider } from '../../../core/backend/BackendProvider.tsx';
import {
  fakeBackend,
  type FakePorts,
} from '../../../core/backend/fake-backend.ts';
import { useRightDrawer } from '../../../core/layouts/main-layout/drawers/drawer-store.ts';
import {
  ShellSlotsProvider,
  type WidgetSourcesSlot,
} from '../../../core/layouts/main-layout/ShellSlots.tsx';
import {
  blurWhenDisabled,
  focusFromKeyboard,
  stopBlurring,
} from '../../../core/hooks/useBusyFocus.testing.ts';
import { queryClient } from '../../../core/utils/queryClient.tsx';
import { widgetQuestion } from '../../edit-mode/node/AskForWidget.tsx';
import { InputWidgetSelection } from '../../edit-mode/node/input-widget/Selection.tsx';
import { UnknownWidget } from '../UnknownWidget.tsx';
import { VizWidgetSelection } from '../../edit-mode/node/viz-widget/Selection.tsx';
import {
  createLiveWidgetRegistry,
  defaultWidgets,
  useWidgetRegistry,
  WidgetRegistryProvider,
  WidgetRegistryVersionProvider,
  type AppWidget,
  type AppWidgetRegistry,
} from '../widgetRegistry.ts';
import {
  installedAppWidgets,
  InstalledWidgetsProvider,
} from './installedWidgets.tsx';
import { WidgetsSettings } from './WidgetsSettings.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const SHA = 'ab'.repeat(32);

/** A package installed, whose widget has this type and kind. */
function installed(
  name: string,
  subType: string,
  kind: 'input' | 'visualization' = 'input'
): InstalledWidget {
  const widget = {
    kind,
    subType,
    icon: 'tabler:typography',
    inputs:
      kind === 'input'
        ? []
        : [{ name: 'text', type: 'str', container: 'scalar' }],
    outputs:
      kind === 'input'
        ? [{ name: '', type: 'str', container: 'scalar', defaultValue: '' }]
        : [],
    settings: [],
    ...(kind === 'visualization' && {
      layout: { col: 0, row: 0, w: 3, h: 2 },
    }),
  } as ManifestWidget;
  const pkg: WidgetPackage = {
    manifest: {
      manifestVersion: 1,
      name,
      version: '1.0.0',
      license: 'MIT',
      repository: `https://example.com/${name}`,
      script: 'widget.js',
      widget,
    },
    script: 'widget()',
  };
  return {
    record: {
      name,
      version: '1.0.0',
      sha256: SHA,
      size: 100,
      source: `${name.slice(1).replace('/', '-')}-1.0.0.tgz`,
      installed: '2026-10-20T12:00:00.000Z',
    },
    pkg,
  };
}

const SYMBOL = installed('@example/symbol', 'Symbol Input');
const BADGE = installed('@example/badge', 'Badge', 'visualization');
// The workspace's own, which the assistant made
const BARS: InstalledWidget = (({ record, pkg }) => ({
  record: { ...record, source: 'widgets/Sales Bars/', own: true },
  pkg,
}))(installed('@workspace/sales-bars', 'Sales Bars', 'visualization'));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  // The source picker's list scrolls to the option picked
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver = vi.fn(
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  ) as unknown as typeof ResizeObserver;
  queryClient.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  stopBlurring();
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

/** Lets the queries answer and the requests settle. */
async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
}

async function render(
  children: ReactNode,
  widgets?: Partial<Widgets>,
  ports: FakePorts = {}
) {
  const backend = fakeBackend({ ...ports, ...(widgets && { widgets }) });
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <BackendProvider backend={backend}>{children}</BackendProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      </QueryClientProvider>
    )
  );
  await settle();
}

async function click(element: Element | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => (element as HTMLElement).click());
  await settle();
}

/**
 * A request that waits until `fail` refuses it with `message`, so that a test sees its button
 * busy first.
 */
function waiting(message: string) {
  let refuse = () => {};
  const request = () =>
    new Promise<never>((_resolve, reject) => {
      refuse = () => reject(new Error(message));
    });
  return {
    request,
    fail: async () => {
      await act(async () => refuse());
      await settle();
    },
  };
}

/**
 * Presses `button` from the keyboard, with the browser taking the focus from it as it turns
 * busy, and checks it did. Returns the button.
 */
async function press<T extends Element>(button: T | null | undefined) {
  expect(button).toBeTruthy();
  const blurred = blurWhenDisabled();
  focusFromKeyboard(button as unknown as HTMLElement);
  await click(button);
  expect(blurred()).toBe(1);
  expect(document.activeElement).toBe(document.body);
  return button!;
}

/**
 * A request that's answered once the test says, so that its button is seen busy first: `request`
 * calls `answer` and gives its result as the answer.
 */
function held<A extends unknown[], R>(answer: (...args: A) => Promise<R>) {
  let give = () => {};
  const request = (...args: A) =>
    new Promise<R>((resolve, reject) => {
      give = () => void answer(...args).then(resolve, reject);
    });
  return {
    request,
    give: async () => {
      await act(async () => give());
      await settle();
    },
  };
}

// The registries the probe was given, and what it drew with the last
const seen: AppWidgetRegistry[] = [];

/** Lists the registry's input widgets, with the package of each installed one. */
function Probe() {
  const registry = useWidgetRegistry();
  seen.push(registry);
  return (
    <ul data-testid="probe">
      {registry.list('input').map(({ config, source }) => (
        <li key={config.subType}>
          {config.subType}
          {source && ` from ${source.name} ${source.version}`}
        </li>
      ))}
    </ul>
  );
}

const probed = () =>
  [...document.querySelectorAll('[data-testid="probe"] li')].map(
    ({ textContent }) => textContent
  );

const BUILT_IN_INPUTS = defaultWidgets
  .filter(({ config }) => config.kind === 'input')
  .map(({ config }) => config.subType)
  .sort();

/**
 * A port with these packages installed, and npm's registry as its source, which installs from it
 * and removes as the backend does.
 */
function widgetsPort(packages: InstalledWidget[]) {
  const port = {
    list: vi.fn(async () => [...packages]),
    remove: vi.fn(async (name: string) => {
      packages.splice(
        packages.findIndex(({ record }) => record.name === name),
        1
      );
    }),
    sources: {
      list: vi.fn(async () => [
        { kind: 'npm' as const, url: NPM_REGISTRY, added: SYMBOL.record.installed },
      ]),
      add: vi.fn(),
      remove: vi.fn(),
      install: vi.fn(async (_url: string, name: string) => {
        const added = {
          ...SYMBOL,
          record: { ...SYMBOL.record, source: `registry.npmjs.org/${name}` },
        };
        packages.push(added);
        return added;
      }),
    },
  };
  return port;
}

/** The button of a card's question before it removes its package. */
const confirmButton = (card: Element, label: 'Remove' | 'Cancel') =>
  [
    ...card.querySelectorAll('[data-testid="confirm-remove-widget"] button'),
  ].find(({ textContent }) => textContent === label);

/** Types in Install from npm's field, or another. */
async function type(text: string, testId = 'npm-package') {
  const input = document.querySelector<HTMLInputElement>(
    `[data-testid="${testId}"]`
  )!;
  await act(async () => {
    const setValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )!.set!;
    setValue.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
}

const npmField = () =>
  document.querySelector<HTMLInputElement>('[data-testid="npm-package"]');
const installButton = () =>
  document.querySelector<HTMLButtonElement>('[data-testid="install-from-npm"]');

describe("the registry's widgets", () => {
  it('are the built-in widgets, then each package that passed its check, framed and marked with its package', () => {
    const { widgets, leftOut } = installedAppWidgets([SYMBOL, BADGE]);
    expect(widgets.slice(0, defaultWidgets.length)).toEqual(defaultWidgets);
    expect(widgets.slice(defaultWidgets.length)).toMatchObject([
      {
        config: SYMBOL.pkg!.manifest.widget,
        source: { name: '@example/symbol', version: '1.0.0' },
      },
      {
        config: BADGE.pkg!.manifest.widget,
        source: { name: '@example/badge', version: '1.0.0' },
      },
    ]);
    expect(leftOut).toEqual([]);
    expect(defaultWidgets.every(({ source }) => source === undefined)).toBe(
      true
    );
  });

  it("leave out a package that failed its check, one whose type another widget has, and one that isn't valid, and say why", () => {
    const failed: InstalledWidget = {
      record: { ...SYMBOL.record, name: '@example/broken' },
      problem: "its file's SHA-256 isn't the one recorded",
    };
    const builtInType = installed('@example/text', 'Text Input');
    // Of the other kind: the backend refuses a type any widget has
    const sameType = installed(
      '@example/other',
      'Symbol Input',
      'visualization'
    );
    const invalid = installed('@example/invalid', 'Invalid Input');
    invalid.pkg!.manifest.license = '';

    const { widgets, leftOut } = installedAppWidgets([
      failed,
      SYMBOL,
      builtInType,
      sameType,
      invalid,
    ]);
    expect(
      widgets.slice(defaultWidgets.length).map(({ source }) => source)
    ).toEqual([{ name: '@example/symbol', version: '1.0.0' }]);
    // The built-in widget keeps its type
    expect(
      widgets.find(({ config }) => config.subType === 'Text Input')!.source
    ).toBeUndefined();
    expect(leftOut.map(({ name }) => name)).toEqual([
      '@example/broken',
      '@example/text',
      '@example/other',
      '@example/invalid',
    ]);
    expect(leftOut[0]!.reason).toBe(failed.problem);
    expect(leftOut[1]!.reason).toBe('another widget has its type, Text Input');
    expect(leftOut[2]!.reason).toBe(
      'another widget has its type, Symbol Input'
    );
    expect(leftOut[3]!.reason).toContain(
      "@example/invalid isn't a valid widget package"
    );
  });
});

describe("the registry's widgets, where packages may replace built-in ones", () => {
  it('put a package that replaces a built-in widget in its place, under its type, and leave out the others of that type', () => {
    const replacing = installed('@example/text-input', 'Text Input');
    const another = installed('@example/text-input-2', 'Text Input');
    const elsewhere = installed('@example/text', 'Text Input');
    const replaces = ({ record }: InstalledWidget) =>
      record.name.startsWith('@example/text-input');

    const { widgets, leftOut } = installedAppWidgets(
      [elsewhere, replacing, another, SYMBOL],
      defaultWidgets,
      replaces
    );
    const at = defaultWidgets.findIndex(
      ({ config }) => config.subType === 'Text Input'
    );
    expect(widgets).toHaveLength(defaultWidgets.length + 1);
    expect(widgets[at]).toMatchObject({
      config: replacing.pkg!.manifest.widget,
      source: { name: '@example/text-input', version: '1.0.0' },
    });
    expect(
      widgets.filter(({ config }) => config.subType === 'Text Input')
    ).toHaveLength(1);
    expect(widgets.at(-1)!.source).toEqual({
      name: '@example/symbol',
      version: '1.0.0',
    });
    expect(leftOut).toEqual([
      {
        name: '@example/text',
        reason: 'another widget has its type, Text Input',
      },
      {
        name: '@example/text-input-2',
        reason: 'another widget has its type, Text Input',
      },
    ]);
  });
});

describe("the registry's widgets, where packages are keyed by another type", () => {
  // As studio keys a third-party extension's widget, by its package's reference
  const typeOf = ({ record }: InstalledWidget) =>
    record.ref?.startsWith('ext:@acme/') ? record.ref : undefined;
  const extension = (name: string, subType: string): InstalledWidget => {
    const { record, pkg } = installed(name, subType);
    return { record: { ...record, ref: `ext:${name}@1.0.0` }, pkg };
  };

  it("give each its type, so it neither takes a built-in widget's type nor collides with another package's", () => {
    const textInput = extension('@acme/text-input', 'Text Input');
    const symbol = extension('@acme/symbol', 'Symbol Input');
    const { widgets, leftOut } = installedAppWidgets(
      [textInput, symbol, SYMBOL],
      defaultWidgets,
      () => true,
      typeOf
    );
    expect(leftOut).toEqual([]);
    const registry = createLiveWidgetRegistry(widgets).registry;
    // The built-in widget keeps its type
    expect(registry.get('input', 'Text Input')).toBe(
      defaultWidgets.find(({ config }) => config.subType === 'Text Input')
    );
    expect(registry.get('input', 'ext:@acme/text-input@1.0.0')).toMatchObject({
      config: {
        ...textInput.pkg!.manifest.widget,
        subType: 'ext:@acme/text-input@1.0.0',
      },
      source: { name: '@acme/text-input', version: '1.0.0' },
    });
    expect(registry.get('input', 'ext:@acme/symbol@1.0.0')!.source!.name).toBe(
      '@acme/symbol'
    );
    expect(registry.get('input', 'Symbol Input')!.source!.name).toBe(
      '@example/symbol'
    );
  });

  it('leave out one whose package failed its check with its type, so its placeholder says why', async () => {
    const reason =
      '@acme/text-input 1.0.0 is blocked on a notice, so it no longer loads: Malware.';
    const blocked: InstalledWidget = {
      record: extension('@acme/text-input', 'Text Input').record,
      problem: reason,
    };
    expect(
      installedAppWidgets([blocked], defaultWidgets, () => false, typeOf)
        .leftOut
    ).toEqual([
      { name: '@acme/text-input', reason, type: 'ext:@acme/text-input@1.0.0' },
    ]);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await render(
      <InstalledWidgetsProvider typeOf={typeOf}>
        <UnknownWidget subType="ext:@acme/text-input@1.0.0" />
        <UnknownWidget subType="Gone Input" />
      </InstalledWidgetsProvider>,
      { list: async () => [blocked] }
    );
    expect(document.body.textContent).toContain(reason);
    expect(document.body.textContent).toContain(
      "This brick isn't available here."
    );
  });
});

describe('a live registry', () => {
  it('keeps its identity as its widgets change, and moves its version on only when they do', () => {
    const live = createLiveWidgetRegistry(defaultWidgets);
    const { registry } = live;
    expect(registry.get('input', 'Symbol Input')).toBeUndefined();
    expect(live.version).toBe(0);
    expect(live.set(defaultWidgets)).toBe(false);
    expect(live.set([...defaultWidgets])).toBe(false);
    expect(live.version).toBe(0);

    const { widgets } = installedAppWidgets([SYMBOL]);
    expect(live.set(widgets)).toBe(true);
    expect(live.version).toBe(1);
    expect(live.registry).toBe(registry);
    expect(registry.get('input', 'Symbol Input')!.source).toEqual({
      name: '@example/symbol',
      version: '1.0.0',
    });
    expect(registry.list('input')).toHaveLength(BUILT_IN_INPUTS.length + 1);

    expect(live.set(defaultWidgets)).toBe(true);
    expect(live.version).toBe(2);
    expect(registry.get('input', 'Symbol Input')).toBeUndefined();
  });

  it('throws on two widgets of a kind with one type, as a registry does', () => {
    const live = createLiveWidgetRegistry(defaultWidgets);
    const twice: AppWidget[] = [...defaultWidgets, defaultWidgets[0]!];
    expect(() => live.set(twice)).toThrow('Two widgets were found');
    expect(() => createLiveWidgetRegistry(twice)).toThrow(
      'Two widgets were found'
    );
  });
});

describe('the installed widgets provider', () => {
  beforeEach(() => {
    seen.length = 0;
  });

  it("gives the built-in widgets at once for a backend that doesn't install packages", async () => {
    await render(
      <InstalledWidgetsProvider>
        <Probe />
      </InstalledWidgetsProvider>
    );
    expect(probed()).toEqual(BUILT_IN_INPUTS);
  });

  it("gives the edition's built-in widgets in place of the default ones, as studio's Highcharts widgets", async () => {
    const textInput = defaultWidgets.find(
      ({ config }) => config.subType == 'Text Input'
    )!;
    const other: AppWidget = { ...textInput };
    await render(
      <InstalledWidgetsProvider
        builtIn={defaultWidgets.map((w) => (w === textInput ? other : w))}
      >
        <Probe />
      </InstalledWidgetsProvider>
    );
    expect(probed()).toEqual(BUILT_IN_INPUTS);
    expect(seen.at(-1)!.get('input', 'Text Input')).toBe(other);
  });

  it('draws its children once the packages are listed, with the built-in widgets and the installed ones', async () => {
    let answer!: (widgets: InstalledWidget[]) => void;
    const list = vi.fn(
      () =>
        new Promise<InstalledWidget[]>((resolve) => {
          answer = resolve;
        })
    );
    await render(
      <InstalledWidgetsProvider>
        <Probe />
      </InstalledWidgetsProvider>,
      { list }
    );
    // A dagboard opened at once would miss them
    expect(document.querySelector('[data-testid="probe"]')).toBeNull();

    await act(async () => answer([SYMBOL, BADGE]));
    await settle();
    expect(probed()).toEqual(
      [...BUILT_IN_INPUTS, 'Symbol Input from @example/symbol 1.0.0'].sort()
    );
    expect(seen.at(-1)!.get('visualization', 'Badge')!.source).toEqual({
      name: '@example/badge',
      version: '1.0.0',
    });
  });

  it('gives the built-in widgets alone when listing the packages fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await render(
      <InstalledWidgetsProvider>
        <Probe />
      </InstalledWidgetsProvider>,
      {
        list: async () => {
          throw new Error('no store');
        },
      }
    );
    expect(probed()).toEqual(BUILT_IN_INPUTS);
    expect(error).toHaveBeenCalledWith(
      'Error listing the installed widgets',
      expect.any(Error)
    );
  });

  it('warns of a package it leaves out, and draws the others', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await render(
      <InstalledWidgetsProvider>
        <Probe />
      </InstalledWidgetsProvider>,
      { list: async () => [installed('@example/text', 'Text Input'), SYMBOL] }
    );
    expect(probed()).toContain('Symbol Input from @example/symbol 1.0.0');
    expect(warn).toHaveBeenCalledWith(
      "The widget package @example/text isn't drawn: another widget has its type, Text Input"
    );
  });

  it('follows an install and a remove with the same registry, so a dagboard open keeps its store', async () => {
    const port = widgetsPort([BADGE]);
    await render(
      <InstalledWidgetsProvider>
        <Probe />
        <WidgetsSettings />
      </InstalledWidgetsProvider>,
      port
    );
    expect(probed()).toEqual(BUILT_IN_INPUTS);
    const registry = seen.at(-1);

    await type('@example/symbol');
    await click(installButton());
    expect(port.sources.install).toHaveBeenCalledWith(
      NPM_REGISTRY,
      '@example/symbol',
      undefined,
      undefined
    );
    expect(probed()).toContain('Symbol Input from @example/symbol 1.0.0');
    expect(seen.at(-1)).toBe(registry);

    const card = [
      ...document.querySelectorAll('[data-testid="installed-widget"]'),
    ].find(({ textContent }) => textContent!.includes('@example/symbol'))!;
    await click(card.querySelector('[data-testid="remove-widget"]'));
    await click(confirmButton(card, 'Remove'));
    expect(port.remove).toHaveBeenCalledWith('@example/symbol');
    expect(probed()).toEqual(BUILT_IN_INPUTS);
    expect(seen.at(-1)).toBe(registry);
  });
});

describe("the selectors' widgets", () => {
  it('say where each comes from: Built-in, or the package installed', async () => {
    const live = createLiveWidgetRegistry(
      installedAppWidgets([SYMBOL, BADGE]).widgets
    );
    const sources = (subType: string) =>
      [...document.querySelectorAll('.mantine-Card-root')]
        .find((card) => card.textContent!.includes(subType))!
        .querySelector('[data-testid="widget-source"]')!;
    await render(
      <WidgetRegistryProvider value={live.registry}>
        <WidgetRegistryVersionProvider value={live.version}>
          <InputWidgetSelection onSelect={() => {}} />
          <VizWidgetSelection
            onSelect={() => {}}
            activeOutputPanel={undefined}
            nodesById={{}}
          />
        </WidgetRegistryVersionProvider>
      </WidgetRegistryProvider>
    );
    expect(sources('Symbol Input').textContent).toBe('@example/symbol 1.0.0');
    expect(sources('Symbol Input').getAttribute('title')).toContain(
      'runs sandboxed'
    );
    expect(sources('Badge').textContent).toBe('@example/badge 1.0.0');
    expect(sources('Text Input').textContent).toBe('Built-in');
    expect(sources('Text Input').getAttribute('title')).toBeNull();
  });

  it("say the assistant made the workspace's own", async () => {
    const live = createLiveWidgetRegistry(installedAppWidgets([BARS]).widgets);
    await render(
      <WidgetRegistryProvider value={live.registry}>
        <WidgetRegistryVersionProvider value={live.version}>
          <VizWidgetSelection
            onSelect={() => {}}
            activeOutputPanel={undefined}
            nodesById={{}}
          />
        </WidgetRegistryVersionProvider>
      </WidgetRegistryProvider>
    );
    const source = [...document.querySelectorAll('.mantine-Card-root')]
      .find((card) => card.textContent!.includes('Sales Bars'))!
      .querySelector('[data-testid="widget-source"]')!;
    expect(source.textContent).toBe('Made with the assistant');
    expect(source.getAttribute('title')).toBe(
      "@workspace/sales-bars 1.0.0, made by the assistant. It runs sandboxed, apart from the app and the workspace's data."
    );
  });
});

describe("the selectors' Ask the assistant", () => {
  beforeEach(() => {
    useAiChatStore.getState().clearPendingQuestion();
    useRightDrawer.getState().close();
  });

  const typeAndAsk = async (text: string) => {
    const input = document.querySelector<HTMLInputElement>(
      '[data-testid="ask-for-widget-input"]'
    )!;
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!;
      setValue.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(
      document.querySelector('[data-testid="ask-for-widget-submit"]')
    );
  };

  it("asks the assistant for a new widget of the selector's kind, in its panel", async () => {
    await render(<InputWidgetSelection onSelect={() => {}} />, widgetsPort([]));
    const button = document.querySelector<HTMLButtonElement>(
      '[data-testid="ask-for-widget-submit"]'
    )!;
    expect(
      document.querySelector('[data-testid="ask-for-widget"]')!.textContent
    ).toContain('Ask the assistant for a new Input Brick');
    // Nothing to ask yet
    expect(button.disabled).toBe(true);

    await typeAndAsk('A slider from 1 to 10');
    expect(useAiChatStore.getState().pendingQuestion).toBe(
      widgetQuestion('input', 'A slider from 1 to 10')
    );
    expect(useRightDrawer.getState().state).toBe('open');
    expect(widgetQuestion('visualization', ' A pie chart ')).toBe(
      "Make a new Viz Brick for this dagboard with create_widget: A pie chart\n\nMake only the Viz Brick, and don't change the dagboard: I'll add it from the Viz Brick picker."
    );
  });

  it("asks on Enter, but not on the Enter that confirms an input method's word", async () => {
    await render(<InputWidgetSelection onSelect={() => {}} />, widgetsPort([]));
    const input = document.querySelector<HTMLInputElement>(
      '[data-testid="ask-for-widget-input"]'
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!.call(input, 'スライダー');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const enter = (init: KeyboardEventInit = {}) =>
      act(async () => {
        input.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...init })
        );
      });

    await enter({ isComposing: true });
    await enter({ keyCode: 229 });
    expect(useAiChatStore.getState().pendingQuestion).toBeUndefined();
    expect(useRightDrawer.getState().state).not.toBe('open');

    await enter();
    expect(useAiChatStore.getState().pendingQuestion).toBe(
      widgetQuestion('input', 'スライダー')
    );
  });

  it("isn't there for a backend that doesn't install packages, or an edition with no assistant of its own", async () => {
    await render(<InputWidgetSelection onSelect={() => {}} />);
    expect(document.querySelector('[data-testid="ask-for-widget"]')).toBeNull();
    await render(
      <ShellSlotsProvider slots={{ assistant: false }}>
        <InputWidgetSelection onSelect={() => {}} />
      </ShellSlotsProvider>,
      widgetsPort([])
    );
    expect(document.querySelector('[data-testid="ask-for-widget"]')).toBeNull();
  });
});

describe("the Settings dialog's Widgets section", () => {
  it('lists each package installed, with its widget, licence, source, file and hash, and why one is not drawn', async () => {
    const broken: InstalledWidget = {
      record: { ...BADGE.record, name: '@example/broken' },
      problem: "its file's SHA-256 isn't the one recorded",
    };
    await render(<WidgetsSettings />, {
      list: async () => [SYMBOL, BADGE, broken],
    });
    const cards = [
      ...document.querySelectorAll('[data-testid="installed-widget"]'),
    ].map(({ textContent }) => textContent);
    expect(cards).toHaveLength(3);
    expect(cards[0]).toContain('@example/symbol 1.0.0');
    expect(cards[0]).toContain('Symbol Input, an input. Licence: MIT.');
    expect(cards[0]).toContain('From example-symbol-1.0.0.tgz');
    expect(cards[0]).toContain(`SHA-256 ${SHA.slice(0, 12)}…`);
    expect(
      document
        .querySelector('[data-testid="installed-widget"] a')!
        .getAttribute('href')
    ).toBe('https://example.com/@example/symbol');
    expect(cards[1]).toContain('Badge, a visualization. Licence: MIT.');
    expect(cards[2]).toContain(
      "Can't be shown: its file's SHA-256 isn't the one recorded"
    );
    expect(document.querySelector('[data-testid="no-widgets"]')).toBeNull();
  });

  it("says the assistant made the workspace's own, in place of its licence and file", async () => {
    await render(<WidgetsSettings />, { list: async () => [BARS] });
    const card = document.querySelector(
      '[data-testid="installed-widget"]'
    )!.textContent;
    expect(card).toContain('@workspace/sales-bars 1.0.0');
    expect(card).toContain(
      'Sales Bars, a visualization. Made by the assistant for this workspace.'
    );
    expect(card).toContain('Made on');
    expect(card).not.toContain('Licence');
    expect(
      document.querySelector('[data-testid="installed-widget"] a')
    ).toBeNull();
  });

  it('says when none is installed', async () => {
    await render(<WidgetsSettings />, { list: async () => [] });
    expect(
      document.querySelector('[data-testid="no-widgets"]')!.textContent
    ).toBe('None yet.');
  });

  it.each([
    ['hides the sources', { list: async () => [] }],
    ['has them', widgetsPort([])],
  ])(
    'installs no package file the user picks, for a backend that %s: a package comes only from a source, by its name',
    async (_, port) => {
      await render(<WidgetsSettings />, port);
      expect(document.querySelector('input[type="file"]')).toBeNull();
      expect(document.querySelector('[data-testid="install-widget"]')).toBeNull();
      expect(document.body.textContent).not.toContain('Install from a file');
      expect(document.body.textContent).toContain(
        'installed by package name from a package registry'
      );
    }
  );

  it('removes a package once the user agrees, and not before', async () => {
    const port = widgetsPort([SYMBOL]);
    await render(<WidgetsSettings />, port);
    const card = document.querySelector('[data-testid="installed-widget"]')!;
    const asking = () =>
      card.querySelector('[data-testid="confirm-remove-widget"]');

    // It asks in place, since a modal would open under the Settings dialog
    await click(card.querySelector('[data-testid="remove-widget"]'));
    expect(asking()!.textContent).toContain('Remove @example/symbol?');
    expect(asking()!.textContent).toContain(
      'Dagboards that use it show a placeholder'
    );
    expect(card.querySelector('[data-testid="remove-widget"]')).toBeNull();
    await click(confirmButton(card, 'Cancel'));
    expect(asking()).toBeNull();
    expect(port.remove).not.toHaveBeenCalled();

    await click(card.querySelector('[data-testid="remove-widget"]'));
    await click(confirmButton(card, 'Remove'));
    expect(port.remove).toHaveBeenCalledWith('@example/symbol');
    expect(
      document.querySelector('[data-testid="no-widgets"]')!.textContent
    ).toBe('None yet.');
  });

  it("keeps the focus as Remove's question takes Remove's place, gives it back, and its package goes", async () => {
    await render(<WidgetsSettings />, widgetsPort([SYMBOL, BADGE]));
    const cards = () => [
      ...document.querySelectorAll('[data-testid="installed-widget"]'),
    ];
    const removeOf = (card: Element) =>
      card.querySelector<HTMLElement>('[data-testid="remove-widget"]');
    const [symbol, badge] = cards();

    // The question takes the place of the Remove that had the focus
    removeOf(symbol!)!.focus();
    await click(removeOf(symbol!));
    expect(document.activeElement).toBe(confirmButton(symbol!, 'Cancel'));
    // and gives it back
    await click(confirmButton(symbol!, 'Cancel'));
    expect(document.activeElement).toBe(removeOf(symbol!));

    // Once the package goes, the next one's Remove has it
    await click(removeOf(symbol!));
    await click(confirmButton(symbol!, 'Remove'));
    await vi.waitFor(() => expect(cards()).toEqual([badge]));
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(removeOf(badge!))
    );

    // and once the last goes, the list's None yet
    await click(removeOf(badge!));
    await click(confirmButton(badge!, 'Remove'));
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        document.querySelector('[data-testid="no-widgets"]')
      )
    );
  });

});

describe("the Widgets section's sources", () => {
  const NPM: PackageSource = {
    kind: 'npm',
    url: NPM_REGISTRY,
    added: '2026-10-20T22:30:00.000Z',
  };

  /** Sources that start with these, and add and remove as the backend does. */
  function sourcesPort(sources: ListedPackageSource[]) {
    return {
      list: vi.fn(async () => [...sources]),
      add: vi.fn(async (_kind: 'npm', url: string) => {
        const added = { ...NPM, url };
        sources.push(added);
        return added;
      }),
      remove: vi.fn(async (url: string) => {
        sources.splice(
          sources.findIndex((source) => source.url === url),
          1
        );
      }),
      install: vi.fn(async (_url: string, name: string, version?: string) => ({
        ...SYMBOL,
        record: {
          ...SYMBOL.record,
          name,
          version: version ?? '2.0.0',
          source: `registry.npmjs.org/${name}`,
        },
      })),
    } satisfies PackageSources;
  }

  const shown = (testId: string) =>
    document.querySelector(`[data-testid="${testId}"]`)?.textContent;

  const sourceCards = () =>
    [...document.querySelectorAll('[data-testid="package-source"]')].map(
      ({ textContent }) => textContent
    );

  it("aren't there, nor Install from npm, for a backend that hides them", async () => {
    await render(<WidgetsSettings />, { list: async () => [] });
    expect(document.body.textContent).not.toContain('Package registries');
    expect(document.body.textContent).not.toContain('Install from npm');
    expect(document.body.textContent).toContain(
      "More widgets, installed by package name from a package registry. This app doesn't offer a package registry yet. Each runs"
    );
    expect(document.querySelector('[data-testid="add-npm-source"]')).toBeNull();
    expect(npmField()).toBeNull();
  });

  it('are there, with Install from npm, for a backend that has them', async () => {
    await render(<WidgetsSettings />, {
      list: async () => [],
      sources: sourcesPort([]),
    });
    expect(document.body.textContent).toContain('Package registries');
    expect(document.body.textContent).toContain('Install from npm');
    expect(document.body.textContent).toContain(
      'More widgets, installed by package name from a package registry you add. Each runs'
    );
    expect(
      document.querySelector('[data-testid="add-npm-source"]')
    ).not.toBeNull();
    expect(npmField()).not.toBeNull();
  });

  it('says a package installed from npm is not yet verified, with the sources hidden', async () => {
    const npm = (name: string): InstalledWidget => ({
      ...SYMBOL,
      record: {
        ...SYMBOL.record,
        name,
        source: `registry.npmjs.org/${name}`,
      },
    });
    const notes = () =>
      [...document.querySelectorAll('[data-testid="installed-widget"]')].map(
        (card) =>
          card.querySelector('[data-testid="widget-not-verified"]')?.textContent
      );
    await render(<WidgetsSettings />, {
      list: async () => [npm('@acme/candlestick'), SYMBOL, BARS],
    });
    expect(notes()).toEqual([
      'Not verified: installed before the app checked provenance and publishers.',
      undefined,
      undefined,
    ]);
    expect(
      document.querySelector('[data-testid="installed-widget"]')!.textContent
    ).toContain('From registry.npmjs.org/@acme/candlestick, on');
  });

  it("are none until the user adds npm's public registry, which Remove takes away again", async () => {
    const sources = sourcesPort([]);
    await render(<WidgetsSettings />, { list: async () => [], sources });
    expect(
      document.querySelector('[data-testid="no-package-sources"]')!.textContent
    ).toBe('None yet.');
    expect(document.body.textContent).toContain(
      'The app downloads none until you add a registry.'
    );

    await click(document.querySelector('[data-testid="add-npm-source"]'));
    expect(sources.add).toHaveBeenCalledWith('npm', NPM_REGISTRY);
    expect(sourceCards()).toHaveLength(1);
    expect(sourceCards()[0]).toContain("npm's public registry");
    expect(sourceCards()[0]).toContain('registry.npmjs.org, added on');
    expect(document.querySelector('[data-testid="add-npm-source"]')).toBeNull();
    expect(
      document.querySelector('[data-testid="no-package-sources"]')
    ).toBeNull();

    await click(
      document.querySelector('[data-testid="remove-package-source"]')
    );
    expect(sources.remove).toHaveBeenCalledWith(NPM_REGISTRY);
    expect(sourceCards()).toEqual([]);
    expect(
      document.querySelector('[data-testid="add-npm-source"]')
    ).toBeTruthy();
  });

  it("say why a source couldn't be added", async () => {
    const sources = {
      ...sourcesPort([]),
      add: async () => {
        throw new Error('the workspace is read-only');
      },
    };
    await render(<WidgetsSettings />, { list: async () => [], sources });
    await click(document.querySelector('[data-testid="add-npm-source"]'));
    expect(
      document.querySelector('[data-testid="package-source-failed"]')!
        .textContent
    ).toBe("Couldn't change the package registries: the workspace is read-only");
    expect(sourceCards()).toEqual([]);
  });

  it("installs a package by its name from npm only once npm's registry is a source", async () => {
    const sources = sourcesPort([]);
    await render(<WidgetsSettings />, { list: async () => [], sources });
    expect(npmField()!.disabled).toBe(true);
    expect(installButton()!.disabled).toBe(true);
    expect(shown('npm-source-needed')).toBe(
      "Add npm's public registry under Package registries first: the app downloads nothing until you do."
    );

    await click(document.querySelector('[data-testid="add-npm-source"]'));
    expect(npmField()!.disabled).toBe(false);
    expect(shown('npm-source-needed')).toBeUndefined();
    await type('@example/symbol');
    await click(installButton());
    expect(sources.install).toHaveBeenCalledWith(
      NPM_REGISTRY,
      '@example/symbol',
      undefined,
      undefined
    );
    expect(shown('npm-installed')).toBe(
      'Installed @example/symbol 2.0.0 from npm.'
    );
    expect(npmField()!.value).toBe('');

    await type('@example/symbol@1.0.0');
    await click(installButton());
    expect(sources.install).toHaveBeenLastCalledWith(
      NPM_REGISTRY,
      '@example/symbol',
      '1.0.0',
      undefined
    );
  });

  it("says why a package wasn't installed from npm, and asks nothing for a name npm doesn't spell so", async () => {
    const sources = {
      ...sourcesPort([NPM]),
      install: vi.fn(async () => {
        throw new Error('registry.npmjs.org has no package @example/nothing');
      }),
    };
    await render(<WidgetsSettings />, { list: async () => [], sources });
    await type('@example/symbol@^1.0.0');
    await click(installButton());
    expect(shown('npm-install-failed')).toBe(
      'Couldn\'t install the package: "^1.0.0" isn\'t an exact version, such as 1.2.0'
    );
    expect(sources.install).not.toHaveBeenCalled();

    await type('@example/nothing');
    await click(installButton());
    expect(shown('npm-install-failed')).toBe(
      "Couldn't install the package: registry.npmjs.org has no package @example/nothing"
    );
    expect(npmField()!.value).toBe('@example/nothing');
  });

  it("have no Add or Remove, for a backend whose sources the user can't change", async () => {
    const { list, install } = sourcesPort([NPM]);
    await render(<WidgetsSettings />, {
      list: async () => [],
      sources: { list, install },
    });
    expect(document.body.textContent).toContain(
      "installed by package name from one of this app's package registries."
    );
    expect(document.body.textContent).toContain(
      "Where packages may be downloaded from, which you can't change here."
    );
    expect(sourceCards()).toHaveLength(1);
    expect(
      document.querySelector('[data-testid="remove-package-source"]')
    ).toBeNull();
    expect(document.querySelector('[data-testid="add-npm-source"]')).toBeNull();
    expect(npmField()!.disabled).toBe(false);
    expect(
      document.querySelector('[data-testid="install-source"]')
    ).toBeNull();
  });

  it('gives Add, Remove and Install back the focus that the browser took from them where their request fails', async () => {
    const adding = waiting('the workspace is read-only');
    const sources = { ...sourcesPort([]), add: vi.fn(adding.request) };
    await render(<WidgetsSettings />, { list: async () => [], sources });
    const add = await press(
      document.querySelector('[data-testid="add-npm-source"]')
    );
    await adding.fail();
    expect(shown('package-source-failed')).toContain('read-only');
    expect(document.activeElement).toBe(add);

    act(() => root.unmount());
    root = createRoot(container);
    queryClient.clear();
    const removing = waiting('the workspace is read-only');
    const installing = waiting('registry.npmjs.org is down');
    const listed = {
      ...sourcesPort([NPM]),
      remove: vi.fn(removing.request),
      install: vi.fn(installing.request),
    };
    await render(<WidgetsSettings />, { list: async () => [], sources: listed });
    const remove = await press(
      document.querySelector('[data-testid="remove-package-source"]')
    );
    await removing.fail();
    expect(shown('package-source-failed')).toContain('read-only');
    expect(document.activeElement).toBe(remove);

    await type('@example/symbol');
    const install = await press(installButton());
    await installing.fail();
    expect(shown('npm-install-failed')).toContain('registry.npmjs.org is down');
    expect(document.activeElement).toBe(install);
  });

  it('keeps the focus as Add and Remove change the registries, each Remove named for its registry', async () => {
    const ACME = {
      ...NPM,
      url: 'https://npm.acme.example/',
      added: '2026-10-21T09:00:00.000Z',
    };
    const port = sourcesPort([ACME]);
    const adding = held(port.add);
    const removing = held(port.remove);
    const sources = {
      ...port,
      add: vi.fn(adding.request),
      remove: vi.fn(removing.request),
    };
    await render(<WidgetsSettings />, { list: async () => [], sources });
    const removes = () => [
      ...document.querySelectorAll<HTMLElement>(
        '[data-testid="remove-package-source"]'
      ),
    ];

    // Add goes once the registry is added, which has the focus on its Remove
    await press(document.querySelector('[data-testid="add-npm-source"]'));
    await adding.give();
    await vi.waitFor(() => expect(removes()).toHaveLength(2));
    expect(removes().map((remove) => remove.getAttribute('aria-label'))).toEqual(
      ['Remove https://npm.acme.example/', "Remove npm's public registry"]
    );
    await vi.waitFor(() => expect(document.activeElement).toBe(removes()[1]));

    // A registry removed gives the focus to the next one's Remove, else the one before
    await press(removes()[0]);
    await removing.give();
    await vi.waitFor(() => expect(removes()).toHaveLength(1));
    await vi.waitFor(() => expect(document.activeElement).toBe(removes()[0]));
    // and the last to None yet
    await press(removes()[0]);
    await removing.give();
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        document.querySelector('[data-testid="no-package-sources"]')
      )
    );
  });

  it("says there's no source yet, for a backend whose sources the user can't change", async () => {
    const { list, install } = sourcesPort([]);
    await render(<WidgetsSettings />, {
      list: async () => [],
      sources: { list, install },
    });
    expect(shown('no-package-sources')).toBe('None yet.');
    expect(document.querySelector('[data-testid="add-npm-source"]')).toBeNull();
    expect(npmField()!.disabled).toBe(true);
    expect(shown('npm-source-needed')).toBe(
      'There is no package registry yet, and the app downloads nothing until there is.'
    );
  });

  it("says what Install does with a package from the source picked: provenance from npm's public registry, and from an org's own where it serves one", async () => {
    const ACME = {
      ...NPM,
      url: 'https://npm.acme.example/',
      added: '2026-10-21T09:00:00.000Z',
    };
    const { list, install } = sourcesPort([ACME, NPM]);
    await render(<WidgetsSettings />, {
      list: async () => [],
      sources: { list, install },
      publishers: {
        list: async () => [
          { channel: 'npm', publisher: '@acme', added: ACME.added },
        ],
      },
    });
    // Install from npm's help, under its label
    const help = () =>
      [...document.querySelectorAll('.mantine-InputWrapper-description')]
        .map(({ textContent }) => textContent)
        .find((text) => text?.startsWith('A package name'));
    expect(help()).toContain(
      "from npm. It must come from a publisher this app allows, with provenance. It's checked against the registry's SHA-512"
    );

    const picker = document.querySelector<HTMLInputElement>(
      '[data-testid="install-source"]'
    );
    await click(picker);
    await click(
      [...document.querySelectorAll('[role="option"]')].find(
        ({ textContent }) => textContent === ACME.url
      )
    );
    expect(help()).toContain(
      "from npm.acme.example. It must come from a publisher this app allows, with provenance where npm.acme.example serves it."
    );
    expect(help()).not.toContain("npm's public registry");
  });

  it("installs from npm's public registry at first, or from the source picked, when there's more than one", async () => {
    const ACME = {
      ...NPM,
      url: 'https://npm.acme.example/',
      added: '2026-10-21T09:00:00.000Z',
    };
    const sources = sourcesPort([ACME, NPM]);
    await render(<WidgetsSettings />, { list: async () => [], sources });
    const picker = document.querySelector<HTMLInputElement>(
      '[data-testid="install-source"]'
    );
    expect(picker!.value).toBe("npm's public registry");

    await type('@example/symbol');
    await click(installButton());
    expect(sources.install).toHaveBeenLastCalledWith(
      NPM_REGISTRY,
      '@example/symbol',
      undefined,
      undefined
    );
    expect(shown('npm-installed')).toBe(
      'Installed @example/symbol 2.0.0 from npm.'
    );

    await click(picker);
    await click(
      [...document.querySelectorAll('[role="option"]')].find(
        ({ textContent }) => textContent === ACME.url
      )
    );
    expect(picker!.value).toBe(ACME.url);
    await type('@example/symbol');
    await click(installButton());
    expect(sources.install).toHaveBeenLastCalledWith(
      ACME.url,
      '@example/symbol',
      undefined,
      undefined
    );
    expect(shown('npm-installed')).toBe(
      'Installed @example/symbol 2.0.0 from npm.acme.example.'
    );
  });
  it('names a source of a kind it has no name for by its URL', async () => {
    await render(<WidgetsSettings />, {
      list: async () => [],
      sources: sourcesPort([
        { kind: 'other', url: 'https://other.example/index.json', added: '' },
      ]),
    });
    expect(sourceCards()).toEqual([
      'https://other.example/index.jsonother.example',
    ]);
  });

  describe("with the edition's shell slot", () => {
    const CATALOGUE: ListedPackageSource = {
      kind: 'catalogue',
      url: 'https://catalogue.example/index.json',
      added: '',
    };
    const SLOT: WidgetSourcesSlot = {
      kinds: {
        catalogue: {
          name: "Acme's catalogue",
          detail: 'signed by Acme',
          help: 'A catalogue entry, by its id.',
        },
      },
      words: {
        sources: "one of your team's sources",
        allows: 'your team allows',
        sourcesHelp: "Where packages come from, which your team's leads choose.",
        publishersHelp: "The publishers your team's leads choose.",
        noSource: 'Your team has no source yet.',
        noPublisher: 'Your team allows no publisher yet.',
      },
    };
    const inSlot = (slot: WidgetSourcesSlot = SLOT) => (
      <ShellSlotsProvider slots={{ widgetSources: slot }}>
        <WidgetsSettings />
      </ShellSlotsProvider>
    );

    it("names a source of the edition's own kind, which installs by the name asked, with its own help and no Remove or publisher", async () => {
      const { list, install } = sourcesPort([CATALOGUE, NPM]);
      await render(inSlot(), {
        list: async () => [],
        sources: { list, install },
        publishers: { list: async () => [] },
      });
      expect(document.body.textContent).toContain(
        "installed by package name from one of your team's sources and a publisher your team allows."
      );
      expect(document.body.textContent).toContain(
        "Where packages come from, which your team's leads choose."
      );
      expect(document.body.textContent).toContain(
        "The publishers your team's leads choose."
      );
      expect(sourceCards()[0]).toBe(
        "Acme's catalogue" + 'catalogue.example, signed by Acme'
      );
      // npm's public registry at first, which needs a publisher
      expect(shown('npm-publisher-needed')).toBe(
        'Your team allows no publisher yet.'
      );
      await click(document.querySelector('[data-testid="install-source"]'));
      await click(
        [...document.querySelectorAll('[role="option"]')].find(
          ({ textContent }) => textContent === "Acme's catalogue"
        )
      );
      expect(shown('npm-publisher-needed')).toBeUndefined();
      expect(document.body.textContent).toContain(
        'A catalogue entry, by its id.'
      );
      await type('acme-pack');
      await click(installButton());
      expect(install).toHaveBeenLastCalledWith(
        CATALOGUE.url,
        'acme-pack',
        undefined,
        undefined
      );
      expect(shown('npm-installed')).toBe(
        "Installed acme-pack 2.0.0 from Acme's catalogue."
      );
    });

    it("says what the edition's words say while there's no source", async () => {
      const { list, install } = sourcesPort([]);
      await render(inSlot(), {
        list: async () => [],
        sources: { list, install },
      });
      expect(shown('npm-source-needed')).toBe('Your team has no source yet.');
    });

    it("says why the user can't install, as the edition says, and takes no package", async () => {
      const { list, install } = sourcesPort([NPM]);
      await render(
        inSlot({ useCannotInstall: () => 'Ask your lead for a seat.' }),
        { list: async () => [], sources: { list, install } }
      );
      expect(shown('npm-install-refused')).toBe('Ask your lead for a seat.');
      expect(npmField()!.disabled).toBe(true);
      expect(installButton()!.disabled).toBe(true);
    });

    it('asks and says what the edition says before it removes a package that goes with others', async () => {
      const port = widgetsPort([installed('@example/symbol', 'Symbol Input')]);
      await render(
        inSlot({
          removal: ({ name }) =>
            name === '@example/symbol'
              ? {
                  title: 'Remove the Acme pack?',
                  text: 'It goes with the Acme pack.',
                }
              : undefined,
        }),
        port
      );
      const card = document.querySelector('[data-testid="installed-widget"]')!;
      await click(card.querySelector('[data-testid="remove-widget"]'));
      expect(
        card.querySelector('[data-testid="confirm-remove-widget"]')!
          .textContent
      ).toBe('Remove the Acme pack?It goes with the Acme pack.CancelRemove');
      await click(confirmButton(card, 'Remove'));
      expect(port.remove).toHaveBeenCalledWith('@example/symbol');
    });
  });
});

describe("Install from npm's check before the install", () => {
  const NPM: PackageSource = {
    kind: 'npm',
    url: NPM_REGISTRY,
    added: '2026-10-20T22:30:00.000Z',
  };
  const CANDLESTICK: WidgetPackage = {
    manifest: {
      ...SYMBOL.pkg!.manifest,
      name: '@acme/candlestick',
      version: '1.2.0',
      description: 'Candles of prices',
      script: 'dist/widget.js',
      stylesheet: 'dist/widget.css',
    },
    script: "fetch('https://api.example.com/prices')",
    stylesheet: '.candle { color: red; }',
  };
  const CHECKED: CheckedPackage = {
    pin: { name: '@acme/candlestick', version: '1.2.0', sha256: 'c'.repeat(64) },
    pkg: CANDLESTICK,
    ref: 'npm:@acme/candlestick@1.2.0',
    registry: NPM_REGISTRY,
    provenance: {
      repository: 'https://github.com/acme/candlestick',
      commit: 'a'.repeat(40),
    },
  };
  // The scan of the package's script and stylesheet: one finding in its script
  const SCAN: CodeScan = {
    schemaVersion: 1,
    files: [
      { file: 'dist/widget.css', findings: [], hosts: [] },
      {
        file: 'dist/widget.js',
        findings: [
          {
            rule: 'network',
            name: 'fetch',
            line: 1,
            column: 1,
            message: 'Calls fetch, which the widget\'s frame refuses',
            hosts: ['api.example.com'],
          },
        ],
        hosts: ['api.example.com'],
      },
    ],
    hosts: ['api.example.com'],
  };

  /** npm as a source, whose check answers CHECKED and whose install installs the package checked. */
  function checkingPort() {
    return {
      list: vi.fn(async () => [NPM]),
      add: vi.fn(),
      remove: vi.fn(),
      check: vi.fn(async () => CHECKED),
      install: vi.fn(
        async (_url: string, name: string, version?: string, sha256?: string) => ({
          record: {
            name,
            version: version!,
            sha256: sha256!,
            size: 100,
            source: `registry.npmjs.org/${name}`,
            installed: '2026-10-21T15:00:00.000Z',
          },
          pkg: CANDLESTICK,
        })
      ),
    } satisfies PackageSources;
  }

  /** A CodeReview whose scan answers SCAN, and the files it was asked to scan. */
  function codeReviewPort() {
    const scanned: CodeReviewFile[][] = [];
    return {
      scanned,
      port: {
        scan: vi.fn(async (files: CodeReviewFile[]) => {
          scanned.push(files);
          return SCAN;
        }),
      },
    };
  }

  const shown = (testId: string) =>
    document.querySelector(`[data-testid="${testId}"]`)?.textContent;
  const checkedCard = () =>
    document.querySelector('[data-testid="npm-checked"]');

  it('shows the package, where it was built and what the scan of its script and stylesheet found, and installs that file only once the user agrees', async () => {
    const sources = checkingPort();
    const review = codeReviewPort();
    await render(
      <WidgetsSettings />,
      { list: async () => [], sources },
      { codeReview: review.port }
    );
    await type('@acme/candlestick');
    await click(installButton());

    expect(sources.check).toHaveBeenCalledWith(
      NPM_REGISTRY,
      '@acme/candlestick',
      undefined
    );
    expect(sources.install).not.toHaveBeenCalled();
    const card = checkedCard()!;
    expect(card.textContent).toContain('@acme/candlestick 1.2.0');
    expect(
      card.querySelector('[data-testid="widget-provenance"]')!.textContent
    ).toBe(
      `Built from github.com/acme/candlestick at ${'a'.repeat(12)}, per its provenance.`
    );
    expect(review.scanned).toEqual([
      [
        { path: 'dist/widget.js', text: CANDLESTICK.script },
        { path: 'dist/widget.css', text: CANDLESTICK.stylesheet },
      ],
    ]);
    expect(
      card.querySelector('[data-testid="code-findings"]')!.textContent
    ).toContain(
      'It flagged 1 thing in 1 of its 2 files. Their code names the host api.example.com.'
    );
    expect(shown('code-finding')).toBe(
      "Line 1: Calls fetch, which the widget's frame refuses"
    );
    expect(installButton()!.disabled).toBe(true);

    await click(card.querySelector('[data-testid="install-checked"]'));
    expect(sources.install).toHaveBeenCalledWith(
      NPM_REGISTRY,
      '@acme/candlestick',
      '1.2.0',
      'c'.repeat(64)
    );
    expect(shown('npm-installed')).toBe(
      'Installed @acme/candlestick 1.2.0 from npm.'
    );
    expect(checkedCard()).toBeNull();
    expect(npmField()!.value).toBe('');
  });

  it('installs nothing once the user cancels or types another package', async () => {
    const sources = checkingPort();
    await render(
      <WidgetsSettings />,
      { list: async () => [], sources },
      { codeReview: codeReviewPort().port }
    );
    await type('@acme/candlestick@1.2.0');
    await click(installButton());
    expect(sources.check).toHaveBeenCalledWith(
      NPM_REGISTRY,
      '@acme/candlestick',
      '1.2.0'
    );
    await click(checkedCard()!.querySelector('[data-testid="cancel-checked"]'));
    expect(checkedCard()).toBeNull();
    expect(npmField()!.value).toBe('@acme/candlestick@1.2.0');

    await click(installButton());
    expect(checkedCard()).not.toBeNull();
    await type('@acme/other');
    expect(checkedCard()).toBeNull();
    expect(sources.install).not.toHaveBeenCalled();
  });

  it("says why a package couldn't be checked, or installed once checked", async () => {
    const sources = {
      ...checkingPort(),
      check: vi.fn(async (): Promise<CheckedPackage> => {
        throw new Error(
          "@acme/candlestick@1.2.0 isn't from a publisher you allow: allow its scope, @acme"
        );
      }),
    };
    await render(
      <WidgetsSettings />,
      { list: async () => [], sources },
      { codeReview: codeReviewPort().port }
    );
    await type('@acme/candlestick');
    await click(installButton());
    expect(shown('npm-install-failed')).toBe(
      "Couldn't install the package: @acme/candlestick@1.2.0 isn't from a publisher you allow: allow its scope, @acme"
    );
    expect(checkedCard()).toBeNull();

    sources.check.mockImplementation(async () => CHECKED);
    sources.install.mockImplementation(async () => {
      throw new Error(
        "@acme/candlestick 1.2.0 isn't the package that was checked: its file's SHA-256 changed since. Check it again."
      );
    });
    await click(installButton());
    expect(shown('npm-install-failed')).toBeUndefined();
    await click(checkedCard()!.querySelector('[data-testid="install-checked"]'));
    expect(shown('npm-install-failed')).toBe(
      "Couldn't install the package: @acme/candlestick 1.2.0 isn't the package that was checked: its file's SHA-256 changed since. Check it again."
    );
    expect(checkedCard()).not.toBeNull();
  });

  it("gives a checked package's Install back the focus that the browser took from it where installing fails", async () => {
    const installing = waiting("its file's SHA-256 changed since");
    const sources = { ...checkingPort(), install: vi.fn(installing.request) };
    await render(
      <WidgetsSettings />,
      { list: async () => [], sources },
      { codeReview: codeReviewPort().port }
    );
    await type('@acme/candlestick');
    await click(installButton());
    const install = await press(
      checkedCard()!.querySelector('[data-testid="install-checked"]')
    );
    await installing.fail();
    expect(shown('npm-install-failed')).toContain('SHA-256 changed since');
    expect(document.activeElement).toBe(install);
  });

  it('checks and installs from the source picked, and drops the package checked once another is picked', async () => {
    const ACME: PackageSource = {
      ...NPM,
      url: 'https://npm.acme.example/',
      added: '2026-10-21T09:00:00.000Z',
    };
    const sources = { ...checkingPort(), list: vi.fn(async () => [ACME, NPM]) };
    await render(
      <WidgetsSettings />,
      { list: async () => [], sources },
      { codeReview: codeReviewPort().port }
    );
    const picker = document.querySelector<HTMLInputElement>(
      '[data-testid="install-source"]'
    );
    const pick = async (label: string) => {
      await click(picker);
      await click(
        [...document.querySelectorAll('[role="option"]')].find(
          ({ textContent }) => textContent === label
        )
      );
    };
    await pick(ACME.url);
    await type('@acme/candlestick');
    await click(installButton());
    expect(sources.check).toHaveBeenLastCalledWith(
      ACME.url,
      '@acme/candlestick',
      undefined
    );
    await click(checkedCard()!.querySelector('[data-testid="install-checked"]'));
    expect(sources.install).toHaveBeenCalledWith(
      ACME.url,
      '@acme/candlestick',
      '1.2.0',
      'c'.repeat(64)
    );
    expect(shown('npm-installed')).toBe(
      'Installed @acme/candlestick 1.2.0 from npm.acme.example.'
    );

    await type('@acme/candlestick');
    await click(installButton());
    expect(checkedCard()).not.toBeNull();
    await pick("npm's public registry");
    expect(picker!.value).toBe("npm's public registry");
    expect(checkedCard()).toBeNull();
    expect(sources.install).toHaveBeenCalledTimes(1);
  });

  it('drops a check that answers after another package was typed', async () => {
    const checking = held(async () => CHECKED);
    const sources = { ...checkingPort(), check: vi.fn(checking.request) };
    await render(
      <WidgetsSettings />,
      { list: async () => [], sources },
      { codeReview: codeReviewPort().port }
    );
    await type('@acme/candlestick');
    await click(installButton());
    await type('@acme/other');
    await checking.give();

    expect(checkedCard()).toBeNull();
    expect(npmField()!.value).toBe('@acme/other');
    expect(installButton()!.disabled).toBe(false);
    expect(sources.install).not.toHaveBeenCalled();
  });

  it("doesn't say why a check failed once another package was typed", async () => {
    const checking = waiting(
      "@acme/candlestick@1.2.0 isn't from a publisher you allow: allow its scope, @acme"
    );
    const sources = { ...checkingPort(), check: vi.fn(checking.request) };
    await render(
      <WidgetsSettings />,
      { list: async () => [], sources },
      { codeReview: codeReviewPort().port }
    );
    await type('@acme/candlestick');
    await click(installButton());
    await type('@other/chart');
    await checking.fail();

    expect(shown('npm-install-failed')).toBeUndefined();
  });

  it('drops a check that answers after another source was picked', async () => {
    const ACME: PackageSource = {
      ...NPM,
      url: 'https://npm.acme.example/',
      added: '2026-10-21T09:00:00.000Z',
    };
    const checking = held(async () => CHECKED);
    const sources = {
      ...checkingPort(),
      list: vi.fn(async () => [ACME, NPM]),
      check: vi.fn(checking.request),
    };
    await render(
      <WidgetsSettings />,
      { list: async () => [], sources },
      { codeReview: codeReviewPort().port }
    );
    const picker = document.querySelector<HTMLInputElement>(
      '[data-testid="install-source"]'
    );
    const pick = async (label: string) => {
      await click(picker);
      await click(
        [...document.querySelectorAll('[role="option"]')].find(
          ({ textContent }) => textContent === label
        )
      );
    };
    await pick(ACME.url);
    await type('@acme/candlestick');
    await click(installButton());
    await pick("npm's public registry");
    await checking.give();

    expect(checkedCard()).toBeNull();
    expect(sources.install).not.toHaveBeenCalled();
  });
});

describe("the Widgets section's publishers", () => {
  const ACME: AllowedPublisher = {
    channel: 'npm',
    publisher: '@acme',
    added: '2026-10-21T12:00:00.000Z',
  };
  const NPM: PackageSource = {
    kind: 'npm',
    url: NPM_REGISTRY,
    added: '2026-10-20T22:30:00.000Z',
  };

  /** Publishers that start with these, and allow and remove as the backend does. */
  function publishersPort(publishers: AllowedPublisher[]) {
    return {
      list: vi.fn(async () => [...publishers]),
      add: vi.fn(async (_channel: 'npm', publisher: string) => {
        const added = { ...ACME, publisher: publisher.trim().toLowerCase() };
        publishers.push(added);
        return added;
      }),
      remove: vi.fn(async (_channel: 'npm', publisher: string) => {
        publishers.splice(
          publishers.findIndex((entry) => entry.publisher === publisher),
          1
        );
      }),
    } satisfies AllowedPublishers;
  }

  const sources = (added: PackageSource[] = [NPM]): PackageSources => ({
    list: async () => [...added],
    add: vi.fn(),
    remove: vi.fn(),
    install: vi.fn(),
  });

  const shown = (testId: string) =>
    document.querySelector(`[data-testid="${testId}"]`)?.textContent;

  const publisherCards = () =>
    [...document.querySelectorAll('[data-testid="allowed-publisher"]')].map(
      ({ textContent }) => textContent
    );

  it("aren't there for a backend that keeps none", async () => {
    await render(<WidgetsSettings />, {
      list: async () => [],
      sources: sources(),
    });
    expect(document.body.textContent).not.toContain('Publishers');
    expect(document.querySelector('[data-testid="publisher"]')).toBeNull();
    expect(shown('npm-publisher-needed')).toBeUndefined();
  });

  it('are none until the user allows one, and Remove takes one away again', async () => {
    const publishers = publishersPort([]);
    await render(<WidgetsSettings />, {
      list: async () => [],
      sources: sources(),
      publishers,
    });
    expect(document.body.textContent).toContain(
      'installed by package name from a package registry you add and a publisher you allow.'
    );
    expect(shown('no-publishers')).toBe('None yet.');
    expect(shown('npm-publisher-needed')).toBe(
      'Allow a publisher under Publishers first.'
    );

    await type(' @Acme ', 'publisher');
    await click(document.querySelector('[data-testid="allow-publisher"]'));
    expect(publishers.add).toHaveBeenCalledWith('npm', ' @Acme ');
    expect(publisherCards()).toHaveLength(1);
    expect(publisherCards()[0]).toContain('@acmenpm scope, allowed on');
    expect(
      document.querySelector<HTMLInputElement>('[data-testid="publisher"]')!
        .value
    ).toBe('');
    expect(shown('no-publishers')).toBeUndefined();
    expect(shown('npm-publisher-needed')).toBeUndefined();

    await type('acme-bot', 'publisher');
    await click(document.querySelector('[data-testid="allow-publisher"]'));
    expect(publisherCards()[1]).toContain('acme-botnpm user, allowed on');

    await click(document.querySelector('[data-testid="remove-publisher"]'));
    expect(publishers.remove).toHaveBeenCalledWith('npm', '@acme');
    expect(publisherCards()).toHaveLength(1);
    expect(publisherCards()[0]).toContain('acme-bot');
  });

  it("say why a publisher couldn't be allowed, keeping what the user typed", async () => {
    const publishers = {
      ...publishersPort([]),
      add: vi.fn(async () => {
        throw new Error(
          '"Acme Corp" isn\'t an npm scope, such as @acme, or an npm user\'s name, such as acme-bot'
        );
      }),
    };
    await render(<WidgetsSettings />, {
      list: async () => [],
      sources: sources(),
      publishers,
    });
    await type('Acme Corp', 'publisher');
    await click(document.querySelector('[data-testid="allow-publisher"]'));
    expect(shown('publisher-failed')).toBe(
      'Couldn\'t change the publishers: "Acme Corp" isn\'t an npm scope, such as @acme, or an npm user\'s name, such as acme-bot'
    );
    expect(
      document.querySelector<HTMLInputElement>('[data-testid="publisher"]')!
        .value
    ).toBe('Acme Corp');
    expect(publisherCards()).toEqual([]);
  });

  it('gives Allow and Remove back the focus that the browser took from them where their request fails', async () => {
    const allowing = waiting('the workspace is read-only');
    const removing = waiting('the workspace is read-only');
    const publishers = {
      ...publishersPort([ACME]),
      add: vi.fn(allowing.request),
      remove: vi.fn(removing.request),
    };
    await render(<WidgetsSettings />, {
      list: async () => [],
      sources: sources(),
      publishers,
    });
    await type('acme-bot', 'publisher');
    const allow = await press(
      document.querySelector('[data-testid="allow-publisher"]')
    );
    await allowing.fail();
    expect(shown('publisher-failed')).toContain('read-only');
    expect(document.activeElement).toBe(allow);

    const remove = await press(
      document.querySelector('[data-testid="remove-publisher"]')
    );
    await removing.fail();
    expect(shown('publisher-failed')).toContain('read-only');
    expect(document.activeElement).toBe(remove);
  });

  it('keeps the focus as Allow and Remove change the publishers, each Remove named for its publisher', async () => {
    const port = publishersPort([ACME]);
    const allowing = held(port.add);
    const removing = held(port.remove);
    const publishers = {
      ...port,
      add: vi.fn(allowing.request),
      remove: vi.fn(removing.request),
    };
    await render(<WidgetsSettings />, {
      list: async () => [],
      sources: sources(),
      publishers,
    });
    const removes = () => [
      ...document.querySelectorAll<HTMLElement>(
        '[data-testid="remove-publisher"]'
      ),
    ];

    // Allowed, the field empties and Allow is disabled: the field has the focus for the next
    await type('acme-bot', 'publisher');
    await press(document.querySelector('[data-testid="allow-publisher"]'));
    await allowing.give();
    await vi.waitFor(() => expect(removes()).toHaveLength(2));
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        document.querySelector('[data-testid="publisher"]')
      )
    );
    expect(removes().map((remove) => remove.getAttribute('aria-label'))).toEqual(
      ['Remove @acme', 'Remove acme-bot']
    );

    // A publisher removed gives the focus to the next one's Remove, else the one before
    await press(removes()[1]);
    await removing.give();
    await vi.waitFor(() => expect(removes()).toHaveLength(1));
    await vi.waitFor(() => expect(document.activeElement).toBe(removes()[0]));
    // and the last to None yet
    await press(removes()[0]);
    await removing.give();
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        document.querySelector('[data-testid="no-publishers"]')
      )
    );
  });

  it("have no Allow or Remove, for a backend whose publishers the user can't change", async () => {
    const { list } = publishersPort([ACME]);
    await render(<WidgetsSettings />, {
      list: async () => [],
      sources: sources(),
      publishers: { list },
    });
    expect(document.body.textContent).toContain(
      'and a publisher this app allows.'
    );
    expect(document.body.textContent).toContain(
      "The npm scopes and npm users that packages may come from, which can't be changed here."
    );
    expect(publisherCards()).toHaveLength(1);
    expect(document.querySelector('[data-testid="publisher"]')).toBeNull();
    expect(document.querySelector('[data-testid="allow-publisher"]')).toBeNull();
    expect(document.querySelector('[data-testid="remove-publisher"]')).toBeNull();
  });

  it("says no publisher is allowed yet, for a backend whose publishers the user can't change", async () => {
    const { list } = publishersPort([]);
    await render(<WidgetsSettings />, {
      list: async () => [],
      sources: sources(),
      publishers: { list },
    });
    expect(shown('no-publishers')).toBe('None yet.');
    expect(shown('npm-publisher-needed')).toBe(
      'No publisher allowed yet. Packages install only from an allowed one.'
    );
  });

  it('shows the repo and commit a package was built from, linked, as its provenance names them', async () => {
    const from = (
      name: string,
      repository: string,
      commit: string
    ): InstalledWidget => ({
      ...SYMBOL,
      record: {
        ...SYMBOL.record,
        name,
        source: `registry.npmjs.org/${name}`,
        ref: `npm:${name}@1.0.0`,
        registry: NPM_REGISTRY,
        provenance: { repository, commit },
      },
    });
    await render(<WidgetsSettings />, {
      list: async () => [
        from('@acme/candlestick', 'https://github.com/acme/candlestick', 'a'.repeat(40)),
        from('@acme/gauge', 'https://gitlab.com/acme/widgets/gauge', 'b'.repeat(40)),
        SYMBOL,
      ],
      sources: sources(),
      publishers: publishersPort([ACME]),
    });
    const cards = [
      ...document.querySelectorAll('[data-testid="installed-widget"]'),
    ];
    const provenance = (card: Element) =>
      card.querySelector('[data-testid="widget-provenance"]');
    const links = (card: Element) =>
      [...provenance(card)!.querySelectorAll('a')].map((a) => [
        a.textContent,
        a.getAttribute('href'),
      ]);
    expect(provenance(cards[0]!)!.textContent).toBe(
      `Built from github.com/acme/candlestick at ${'a'.repeat(12)}, per its provenance.`
    );
    expect(links(cards[0]!)).toEqual([
      ['github.com/acme/candlestick', 'https://github.com/acme/candlestick'],
      ['a'.repeat(12), `https://github.com/acme/candlestick/commit/${'a'.repeat(40)}`],
    ]);
    expect(links(cards[1]!)).toEqual([
      ['gitlab.com/acme/widgets/gauge', 'https://gitlab.com/acme/widgets/gauge'],
      ['b'.repeat(12), `https://gitlab.com/acme/widgets/gauge/-/commit/${'b'.repeat(40)}`],
    ]);
    expect(
      cards.map((card) =>
        card.querySelector('[data-testid="widget-not-verified"]')
      )
    ).toEqual([null, null, null]);
    expect(provenance(cards[2]!)).toBeNull();
  });
});
