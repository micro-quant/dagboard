// @vitest-environment jsdom
// The Input and Viz Brick pickers' search: it lists the widgets whose names match, and
// says so when none does, beside Ask the assistant, and tells a screen reader how many match.
import { act, forwardRef, type ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendProvider } from '../../../core/backend/BackendProvider.tsx';
import { fakeBackend } from '../../../core/backend/fake-backend.ts';
import { InputWidgetSelection } from './input-widget/Selection.tsx';
import { VizWidgetSelection } from './viz-widget/Selection.tsx';
import { matchesSearch } from './WidgetPicker.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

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
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function render(children: ReactNode) {
  await act(async () =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <BackendProvider backend={fakeBackend()}>{children}</BackendProvider>
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

/** Types the search into the picker's Search field. */
async function search(text: string) {
  const input = container.querySelector<HTMLInputElement>('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const empty = () =>
  container.querySelector('[data-testid="no-widget-matches"]')?.textContent;

const said = () =>
  container.querySelector('[data-testid="widget-search-status"]')?.textContent;

const cards = () => container.querySelectorAll('.mantine-Card-root').length;

describe("the Input and Viz Brick pickers' search", () => {
  it('matches the names, ignoring case, and every widget when empty', () => {
    expect(matchesSearch({ subType: 'DateTime Picker' }, 'datetime')).toBe(
      true
    );
    expect(matchesSearch({ subType: 'DateTime Picker' }, '')).toBe(true);
    expect(matchesSearch({ subType: 'DateTime Picker' }, 'zzzz')).toBe(false);
  });

  it('ignores the spaces around the search, such as the one a phone adds after a word', () => {
    expect(matchesSearch({ subType: 'Bar Chart' }, 'chart ')).toBe(true);
    expect(matchesSearch({ subType: 'Bar Chart' }, '  bar')).toBe(true);
    expect(matchesSearch({ subType: 'Bar Chart' }, '   ')).toBe(true);
  });

  it('says when no Input Brick matches, and lists them again once the search is cleared', async () => {
    await render(<InputWidgetSelection onSelect={() => {}} />);
    const all = cards();
    expect(all).toBeGreaterThan(0);
    expect(empty()).toBeUndefined();

    await search('zzzz');
    expect(cards()).toBe(0);
    expect(empty()).toBe('No Input Brick matches "zzzz"');

    await search('');
    expect(cards()).toBe(all);
    expect(empty()).toBeUndefined();
  });

  it('says when no Viz Brick matches', async () => {
    await render(
      <VizWidgetSelection
        onSelect={() => {}}
        activeOutputPanel={undefined}
        nodesById={{}}
      />
    );
    expect(cards()).toBeGreaterThan(0);

    await search('zzzz');
    expect(cards()).toBe(0);
    expect(empty()).toBe('No Viz Brick matches "zzzz"');
  });

  it('lists every Viz Brick for a search of only spaces, and says the search without them', async () => {
    await render(
      <VizWidgetSelection
        onSelect={() => {}}
        activeOutputPanel={undefined}
        nodesById={{}}
      />
    );
    const all = cards();

    await search('   ');
    expect(cards()).toBe(all);
    expect(empty()).toBeUndefined();

    await search('zzzz ');
    expect(empty()).toBe('No Viz Brick matches "zzzz"');
  });

  it('tells a screen reader how many Input Bricks match, from a status region that stays mounted', async () => {
    await render(<InputWidgetSelection onSelect={() => {}} />);
    const region = container.querySelector('[data-testid="widget-search-status"]');
    expect(region?.getAttribute('role')).toBe('status');
    expect(said()).toBe('');

    await search('date');
    expect(said()).toBe(`${cards()} Input Bricks match`);
    await search('zzzz');
    expect(said()).toBe('No Input Brick matches "zzzz"');
    // The same region, not one that arrives with its text
    expect(container.querySelector('[data-testid="widget-search-status"]')).toBe(region);
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
    await search(' ');
    expect(said()).toBe('');
  });

  it('tells a screen reader how many Viz Bricks match, one in the singular', async () => {
    await render(
      <VizWidgetSelection
        onSelect={() => {}}
        activeOutputPanel={undefined}
        nodesById={{}}
      />
    );
    await search('chart');
    expect(cards()).toBeGreaterThan(1);
    expect(said()).toBe(`${cards()} Viz Bricks match`);
    await search('sunburst');
    expect(cards()).toBe(1);
    expect(said()).toBe('1 Viz Brick matches');
    await search('zzzz');
    expect(said()).toBe('No Viz Brick matches "zzzz"');
  });
});
