// @vitest-environment jsdom
// The theme's name for close (×) buttons: a dialog's, a drawer's and a notification's are
// named Close, in the chosen language, and a button that names itself keeps its own name. And
// its tooltips, which are never wider than the screen and stay open with the pointer on them. And the scheme it shows: a page's forced
// theme, such as the report's light, over an AI client's, over the user's. And a titled notification's message, in
// the dimmed colour that keeps AA contrast. And the tab's icon, which follows the
// system's scheme, as the browser's tab strip does. And Mantine's transitions, which stop
// with the system's reduce motion. And the chosen segment and the open tab, which forced colours
// show too, as they do a spinner's turning and a loading bar. And a focused field's border, at 3:1 in the dark scheme. And a link among a line's
// words, which is underlined. And a long word in a dialog's title or an alert, which wraps. And a line
// cut with an ellipsis, which takes its direction from its first letter. And the
// labels drawn on the primary's fill, in the text colour that passes AA on it, a combobox's
// highlighted option's among them.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, forwardRef, useState } from 'react';
import {
  Alert,
  Anchor,
  CloseButton,
  Drawer,
  Indicator,
  Loader,
  Modal,
  NavLink,
  Notification,
  Pagination,
  Progress,
  SegmentedControl,
  Select,
  Tabs,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import {
  addLanguage,
  chooseLocale,
  ENGLISH,
} from '@microquant/model/core/i18n/locale';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';

import type { DefaultAppearance } from '../appearance/Appearance.types.ts';
import { renderWithAppearance } from '../appearance/render-with-appearance.tsx';
import themeClasses from './ThemeProvider.module.css';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

addLanguage('it', async () => ({ catalog: { Close: 'Chiudi' } }));

const DEFAULTS: DefaultAppearance = {
  fields: [],
  branding: {
    name: 'Edition',
    title: 'Edition Studio',
    logo: { light: '/light.svg', dark: '/dark.svg' },
  },
};

let unmount: (() => void) | undefined;

afterEach(async () => {
  unmount?.();
  unmount = undefined;
  document.body.innerHTML = '';
  await act(() => chooseLocale(ENGLISH));
});

/** The names of the close buttons in the dialog, drawer or notification with `testId`. */
const closeNames = (testId: string) =>
  [
    ...document.querySelectorAll<HTMLButtonElement>(
      `[data-testid="${testId}"] button`
    ),
  ].map((button) => button.getAttribute('aria-label'));

it("names a dialog's, a drawer's and a notification's close button Close, in the chosen language", async () => {
  const rendered = await renderWithAppearance(
    <>
      <Modal opened onClose={() => {}} title="Share" data-testid="modal">
        Shared
      </Modal>
      <Drawer opened onClose={() => {}} title="Inputs" data-testid="drawer">
        Inputs
      </Drawer>
      <Notification title="Saved" onClose={() => {}} data-testid="notification">
        Prices
      </Notification>
      <div data-testid="own">
        <CloseButton aria-label="Dismiss" />
      </div>
    </>,
    { defaults: DEFAULTS }
  );
  unmount = rendered.unmount;

  expect(closeNames('modal')).toEqual(['Close']);
  expect(closeNames('drawer')).toEqual(['Close']);
  expect(closeNames('notification')).toEqual(['Close']);
  expect(closeNames('own')).toEqual(['Dismiss']);

  await act(() =>
    chooseLocale({ language: 'it', formats: null, timeZone: null })
  );
  expect(closeNames('modal')).toEqual(['Chiudi']);
  expect(closeNames('notification')).toEqual(['Chiudi']);
});

it('keeps a tooltip within the screen: one line where it fits, wrapped where not, or the width it asks for', async () => {
  const rendered = await renderWithAppearance(
    <>
      <Tooltip opened label="Add a notebook, code, a workbook, a CSV file or the data the code reads">
        <button>Add</button>
      </Tooltip>
      <Tooltip opened multiline w={220} label="Its own width">
        <button>Own</button>
      </Tooltip>
    </>,
    { defaults: DEFAULTS }
  );
  unmount = rendered.unmount;
  const [long, own] = [...document.querySelectorAll<HTMLElement>('.mantine-Tooltip-tooltip')].map((tooltip) => getComputedStyle(tooltip));

  expect(long!.maxWidth).toBe('calc(100vw - 16px)');
  expect(long!.width).toBe('max-content');
  expect(long!.whiteSpace).toBe('normal');
  expect(own!.width).toBe('calc(13.75rem * var(--mantine-scale))');
});

it('keeps a tooltip open while the pointer crosses from its target onto it and stays on it, and closes it as the pointer leaves', async () => {
  const rendered = await renderWithAppearance(
    <Tooltip label="Expand the graph">
      <button>Expand</button>
    </Tooltip>,
    { defaults: DEFAULTS }
  );
  unmount = rendered.unmount;
  const shown = () => document.querySelector<HTMLElement>('.mantine-Tooltip-tooltip');
  const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

  act(() => {
    document.querySelector('button')!.dispatchEvent(new MouseEvent('mouseenter'));
  });
  await vi.waitFor(() => expect(shown()).not.toBeNull());
  const tooltip = shown()!;
  // It takes the pointer, so the pointer can rest on it
  expect(getComputedStyle(tooltip).pointerEvents).toBe('auto');

  act(() => {
    document.querySelector('button')!.dispatchEvent(new MouseEvent('mouseleave'));
    tooltip.dispatchEvent(new MouseEvent('mouseenter'));
  });
  await pause(400);
  expect(shown()).toBe(tooltip);

  act(() => {
    tooltip.dispatchEvent(new MouseEvent('mouseleave'));
  });
  await vi.waitFor(() => expect(shown()).toBeNull());
});

it("draws a titled notification's message in the theme's dimmed colour, in both schemes", async () => {
  const rendered = await renderWithAppearance(
    <Notification title="Error: Logic Brick validation" data-testid="titled">
      Show 6 more errors
    </Notification>,
    { defaults: DEFAULTS, colorScheme: 'dark' }
  );
  unmount = rendered.unmount;
  const message = document.querySelector<HTMLElement>(
    '[data-testid="titled"] .mantine-Notification-description'
  )!;

  // The module's rule, for the message with a title, as Mantine marks it
  expect(themeClasses.notificationDescription).toBeTruthy();
  expect(message.classList).toContain(themeClasses.notificationDescription);
  expect(message.hasAttribute('data-with-title')).toBe(true);
});

it("wraps a long word in a notification's title and message, which Mantine cuts with an ellipsis", async () => {
  const rendered = await renderWithAppearance(
    <Notification title="Error: Couldn't save the Logic Brick" data-testid="long">
      A Logic Brick called workspace/finance/sector_returns_by_region exists already.
    </Notification>,
    { defaults: DEFAULTS }
  );
  unmount = rendered.unmount;
  for (const part of ['title', 'description']) {
    const element = document.querySelector<HTMLElement>(
      `[data-testid="long"] .mantine-Notification-${part}`
    )!;
    expect(getComputedStyle(element).overflowWrap).toBe('anywhere');
  }
});

it("wraps a long word in a dialog's title and in an alert's title and message, where a dialog cut it at its edge", async () => {
  const name = 'Supercalifragilistic'.repeat(10);
  const rendered = await renderWithAppearance(
    <Modal opened onClose={() => {}} title={`Delete ${name}`} data-testid="dialog">
      <Alert title="This can't be undone" data-testid="alert">
        {`This will delete the dagboard "${name}".`}
      </Alert>
    </Modal>,
    { defaults: DEFAULTS }
  );
  unmount = rendered.unmount;
  for (const selector of [
    '.mantine-Modal-title',
    '[data-testid="alert"] .mantine-Alert-title',
    '[data-testid="alert"] .mantine-Alert-message',
  ]) {
    const element = document.querySelector<HTMLElement>(selector)!;
    expect(getComputedStyle(element).overflowWrap).toBe('anywhere');
  }
});

it('lays a line cut at its end out in the direction of its first letter, so an Arabic name keeps its start', async () => {
  const name = 'تقرير المبيعات للفروع الشمالية 2024 الربع 3';
  const rendered = await renderWithAppearance(
    <>
      <Text truncate data-testid="truncate">
        {name}
      </Text>
      <Text truncate="end" data-testid="end">
        {name}
      </Text>
      <Text truncate="start" data-testid="start">
        {name}
      </Text>
      <Text data-testid="whole">{name}</Text>
      <NavLink label={name} noWrap data-testid="nav" />
      <NavLink label={name} data-testid="nav-wraps" />
    </>,
    { defaults: DEFAULTS }
  );
  unmount = rendered.unmount;
  const bidi = (selector: string) =>
    getComputedStyle(document.querySelector<HTMLElement>(selector)!).unicodeBidi;
  expect(bidi('[data-testid="truncate"]')).toBe('plaintext');
  expect(bidi('[data-testid="end"]')).toBe('plaintext');
  // Cut at its start, it sets its own direction, which plaintext would undo
  expect(bidi('[data-testid="start"]')).not.toBe('plaintext');
  expect(bidi('[data-testid="whole"]')).not.toBe('plaintext');
  expect(bidi('[data-testid="nav"] .mantine-NavLink-body')).toBe('plaintext');
  expect(bidi('[data-testid="nav-wraps"] .mantine-NavLink-body')).not.toBe(
    'plaintext'
  );
});

it('marks the chosen segment and the open tab in forced colours, in system colours', async () => {
  // The segment's indicator watches its size
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const rendered = await renderWithAppearance(
    <>
      <SegmentedControl data={['Light', 'Dark', 'System']} value="System" />
      <Tabs value="link">
        <Tabs.List>
          <Tabs.Tab value="link">Link</Tabs.Tab>
          <Tabs.Tab value="pdf">PDF</Tabs.Tab>
        </Tabs.List>
      </Tabs>
    </>,
    { defaults: DEFAULTS }
  );
  unmount = rendered.unmount;

  // The module's classes, on the segment's indicator and on each tab, as Mantine marks the open one
  expect(themeClasses.segmentIndicator).toBeTruthy();
  expect(
    document.querySelector('.mantine-SegmentedControl-indicator')!.classList
  ).toContain(themeClasses.segmentIndicator);
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const tabClass = themeClasses.tab!;
  expect(tabClass).toBeTruthy();
  expect(tabs.map((tab) => tab.classList.contains(tabClass))).toEqual([
    true,
    true,
  ]);
  expect(tabs.map((tab) => tab.hasAttribute('data-active'))).toEqual([
    true,
    false,
  ]);

  // Their rules, which only forced colours apply
  const css = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), 'ThemeProvider.module.css'),
    'utf8'
  );
  const forced = css.slice(css.indexOf('@media (forced-colors: active) {'));
  expect(forced).toMatch(/\.segmentIndicator \{\s*border: 2px solid Highlight;/);
  expect(forced).toMatch(
    /\.tab:not\(\[data-active\]\),\s*\.tab:hover:not\(\[data-active\]\) \{\s*border-color: Canvas;/
  );
  expect(forced).toMatch(/\.tab\[data-active\] \{\s*border-color: Highlight;/);
});

it("keeps a spinner's gap and a loading bar's fill in forced colours", async () => {
  const rendered = await renderWithAppearance(
    <>
      <Loader size="sm" />
      <Progress value={100} />
    </>,
    { defaults: DEFAULTS }
  );
  unmount = rendered.unmount;

  // The module's classes, on the spinner, whose ring is its ::after, and on the bar's fill
  expect(themeClasses.loader).toBeTruthy();
  expect(
    document.querySelector('.mantine-Loader-root')!.classList
  ).toContain(themeClasses.loader);
  expect(themeClasses.progressSection).toBeTruthy();
  expect(
    document.querySelector('.mantine-Progress-section')!.classList
  ).toContain(themeClasses.progressSection);

  // Their rules, which only forced colours apply: the ring's transparent quarter, which they would
  // draw in the text colour, in the page colour, and the fill, which they would paint in the page
  // colour, in the highlight
  const css = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), 'ThemeProvider.module.css'),
    'utf8'
  );
  const forced = css.slice(css.indexOf('@media (forced-colors: active) {'));
  expect(forced).toMatch(
    /\.loader::after \{\s*border-left-color: Canvas !important;/
  );
  expect(forced).toMatch(
    /\.progressSection \{\s*forced-color-adjust: none;\s*background-color: Highlight !important;/
  );
});

it("keeps the tab's icon on the system's scheme when the user picks the other", async () => {
  const icon = document.createElement('link');
  icon.rel = 'icon';
  icon.href = '/favicon-dark.ico';
  document.head.append(icon);
  try {
    // The system is light, and the user picked Dark
    const rendered = await renderWithAppearance(<div />, {
      defaults: DEFAULTS,
      colorScheme: 'dark',
    });
    unmount = rendered.unmount;

    expect(
      document.documentElement.getAttribute('data-mantine-color-scheme')
    ).toBe('dark');
    expect(icon.getAttribute('href')).toBe('/favicon-dark.ico');
  } finally {
    icon.remove();
  }
});

/** A dialog that opens on its button, with Mantine's default transition */
function OpensDialog() {
  const [opened, setOpened] = useState(false);
  return (
    <>
      <button onClick={() => setOpened(true)}>Open</button>
      <Modal opened={opened} onClose={() => setOpened(false)} title="Settings">
        Theme
      </Modal>
    </>
  );
}

/**
 * Opens the dialog with the system's reduce motion `reduce`, and gives its transition's length,
 * which is empty where Mantine shows it at once, with no transition
 */
async function openDialogsTransition(reduce: boolean) {
  // The system's preference, which the render's own stub of matchMedia doesn't replace
  const matchMedia = vi.fn((query: string) => ({
    matches: reduce && query === '(prefers-reduced-motion: reduce)',
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  const own = Object.getOwnPropertyDescriptor(window, 'matchMedia');
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    get: () => matchMedia,
    set: () => {},
  });
  try {
    const rendered = await renderWithAppearance(<OpensDialog />, {
      defaults: DEFAULTS,
    });
    unmount = rendered.unmount;
    // No animation frame runs until the dialog has been looked for after the click: jsdom runs
    // the frames on a 16 ms timer, which a busy machine's click and render can outlast, and the
    // transition's first frame would then mount the dialog as if it opened at once. The frames
    // held run once it has been looked for.
    const held = new Map<number, FrameRequestCallback>();
    const requestFrame = window.requestAnimationFrame;
    const cancelFrame = window.cancelAnimationFrame;
    let lastFrame = 0;
    window.requestAnimationFrame = (callback) => {
      lastFrame += 1;
      held.set(lastFrame, callback);
      return lastFrame;
    };
    window.cancelAnimationFrame = (frame) => {
      held.delete(frame);
    };
    const content = () =>
      document.querySelector<HTMLElement>('.mantine-Modal-content');
    let atOnce: boolean;
    try {
      await act(async () =>
        rendered.container.querySelector('button')!.click()
      );
      atOnce = content() !== null;
    } finally {
      window.requestAnimationFrame = requestFrame;
      window.cancelAnimationFrame = cancelFrame;
    }
    await act(async () => {
      const frames = [...held.values()];
      held.clear();
      frames.forEach((frame) => frame(performance.now()));
    });
    // A transition starts on the next frame
    await vi.waitFor(async () => {
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      expect(content()).not.toBeNull();
    });
    return { atOnce, transition: content()!.style.transitionDuration };
  } finally {
    if (own) {
      Object.defineProperty(window, 'matchMedia', own);
    } else {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  }
}

it("opens a dialog at once with the system's reduce motion on, and with its transition without", async () => {
  expect(await openDialogsTransition(true)).toEqual({
    atOnce: true,
    transition: '',
  });
  unmount?.();
  unmount = undefined;
  document.body.innerHTML = '';

  const moving = await openDialogsTransition(false);
  expect(moving.atOnce).toBe(false);
  expect(moving.transition).toMatch(/^[1-9]\d*ms$/);
});

it("shows a page's forced theme over an AI client's, and the client's over the user's", async () => {
  const shown = () =>
    document.documentElement.getAttribute('data-mantine-color-scheme');
  const client = await renderWithAppearance(<div />, {
    defaults: DEFAULTS,
    colorScheme: 'light',
    forcedTheme: 'dark',
  });
  expect(shown()).toBe('dark');
  client.unmount();

  // A report forces light in its page's search
  window.history.replaceState(null, '', '/?layout=report&forcedTheme=light');
  try {
    const report = await renderWithAppearance(<div />, {
      defaults: DEFAULTS,
      colorScheme: 'dark',
      forcedTheme: 'dark',
    });
    unmount = report.unmount;
    expect(shown()).toBe('light');
  } finally {
    window.history.replaceState(null, '', '/');
  }
});

it("borders a focused field in the primary, or in the dark scheme in the primary's text colour", async () => {
  const rendered = await renderWithAppearance(<TextInput label="Name" />, {
    defaults: DEFAULTS,
    colorScheme: 'dark',
  });
  unmount = rendered.unmount;
  expect(themeClasses.input).toBeTruthy();
  expect(document.querySelector('input')!.classList).toContain(
    themeClasses.input
  );

  // The primary's fill is under 3:1 on a dark field: its text colour, the links', isn't
  const css = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), 'ThemeProvider.module.css'),
    'utf8'
  );
  expect(css).toMatch(
    /&:focus \{\s*border-color: light-dark\(\s*var\(--mantine-primary-color-filled\),\s*var\(--mantine-color-anchor\)\s*\);/
  );
});

it("underlines a link among a line's words, and leaves one on its own, or one that asks for none, as Mantine has it", async () => {
  const rendered = await renderWithAppearance(
    <>
      <Text size="xs" c="dimmed">
        The key stays in this browser.{' '}
        <Anchor component="button" data-testid="inline">
          How the key is stored
        </Anchor>
      </Text>
      <Anchor href="/samples" data-testid="alone">
        See all samples
      </Anchor>
      <Anchor href="/card" underline="never" data-testid="never">
        A card
      </Anchor>
    </>,
    { defaults: DEFAULTS }
  );
  unmount = rendered.unmount;
  const anchorClass = themeClasses.anchor!;
  expect(anchorClass).toBeTruthy();
  const link = (testId: string) =>
    document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
  // Every link has the class, and Mantine's mark of how it's underlined
  for (const testId of ['inline', 'alone', 'never']) {
    expect(link(testId).classList).toContain(anchorClass);
  }
  expect(link('inline').getAttribute('data-underline')).toBe('hover');
  expect(link('inline').parentElement!.tagName).toBe('P');
  expect(link('alone').parentElement!.tagName).not.toMatch(/^(P|SPAN)$/);
  expect(link('never').getAttribute('data-underline')).toBe('never');

  // The rule: a link that Mantine underlines on hover, inside a line's text, is underlined
  const css = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), 'ThemeProvider.module.css'),
    'utf8'
  );
  expect(css).toMatch(
    /:where\(p, span, :global\(\.mantine-Alert-message\)\) > \.anchor\[data-underline='hover'\] \{\s*text-decoration: underline;/
  );
});

it("draws an Indicator's label and Pagination's current page on the primary in its contrast colour, and leaves other colours as Mantine has them", async () => {
  const rendered = await renderWithAppearance(
    <>
      <Indicator label="6" data-testid="primary-indicator">
        <div />
      </Indicator>
      <Indicator label="7" color="orange" data-testid="orange-indicator">
        <div />
      </Indicator>
      <Indicator label="8" autoContrast data-testid="auto-indicator">
        <div />
      </Indicator>
      <Pagination total={3} data-testid="primary-pager" />
      <Pagination total={3} color="red" data-testid="red-pager" />
    </>,
    { defaults: DEFAULTS }
  );
  unmount = rendered.unmount;
  const variable = (testId: string, name: string) =>
    document
      .querySelector<HTMLElement>(`[data-testid="${testId}"]`)!
      .style.getPropertyValue(name);

  expect(variable('primary-indicator', '--indicator-text-color')).toBe(
    'var(--mantine-primary-color-contrast)'
  );
  expect(variable('orange-indicator', '--indicator-text-color')).toBe('');
  expect(variable('auto-indicator', '--indicator-text-color')).not.toBe(
    'var(--mantine-primary-color-contrast)'
  );
  expect(variable('primary-pager', '--pagination-active-color')).toBe(
    'var(--mantine-primary-color-contrast)'
  );
  expect(variable('red-pager', '--pagination-active-color')).toBe('');
});

it("draws the option the keyboard is on in a select's list in the primary's contrast colour", async () => {
  // The list's scroll area watches its size, and the option the keyboard moves onto is scrolled
  // into view, neither of which jsdom has
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const { scrollIntoView } = Element.prototype;
  Element.prototype.scrollIntoView = () => {};
  onTestFinished(() => {
    vi.unstubAllGlobals();
    Element.prototype.scrollIntoView = scrollIntoView;
  });
  const rendered = await renderWithAppearance(
    <Select
      label="Language"
      data={['English', 'Deutsch']}
      comboboxProps={{ withinPortal: false, transitionProps: { duration: 0 } }}
      data-testid="select"
    />,
    { defaults: DEFAULTS }
  );
  unmount = rendered.unmount;
  const input = document.querySelector<HTMLInputElement>(
    '[data-testid="select"]'
  )!;
  await act(async () => {
    input.focus();
    input.click();
  });
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        code: 'ArrowDown',
        bubbles: true,
      })
    );
    // Mantine moves onto the option in the next frame
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

  // Mantine marks the option the keyboard is on, which the rule below matches
  const highlighted = document.querySelectorAll(
    '[data-combobox-option][data-combobox-selected]'
  );
  expect(highlighted).toHaveLength(1);
  expect(highlighted[0]!.textContent).toBe('English');

  const css = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), 'ThemeProvider.module.css'),
    'utf8'
  );
  expect(css).toMatch(
    /:global\(\[data-combobox-option\]\[data-combobox-selected\]\) \{\s*color: var\(--mantine-primary-color-contrast\);/
  );

  // Closed before the stubs go, as the list's pending moves need them
  rendered.unmount();
  unmount = undefined;
});
