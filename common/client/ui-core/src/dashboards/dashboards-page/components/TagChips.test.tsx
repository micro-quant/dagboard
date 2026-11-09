// @vitest-environment jsdom
// jsdom provides the browser globals that React and Mantine read.
//
// The Dagboards page's tag chips: on the bar above the list, with their counts, and on a
// dagboard's card, whose link a chip doesn't follow.
import { act, forwardRef, useState } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FAVORITE_TAG } from './data-list-processing/utils/DBMD-list-processing-utils.ts';
import { TagChip, TagChipBar } from './TagChips.tsx';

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
  }));
  // Any and All's indicator watches its size
  globalThis.ResizeObserver = vi.fn(
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  ) as unknown as typeof ResizeObserver;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function render(ui: React.ReactNode) {
  await act(async () =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>{ui}</MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

const buttons = () =>
  [...container.querySelectorAll('button')].map((b) => [
    b.textContent,
    b.getAttribute('aria-pressed'),
  ]);

const COUNTS = [
  { tag: FAVORITE_TAG, count: 1 },
  { tag: 'fx', count: 2 },
  { tag: 'rates', count: 1 },
];

describe('the tag chip bar', () => {
  it('shows each tag with its count, the favorites first, as buttons pressed while picked', async () => {
    const onToggle = vi.fn();
    await render(
      <TagChipBar
        counts={COUNTS}
        selectedTags={['fx']}
        tagMatch="any"
        onToggle={onToggle}
        onClear={vi.fn()}
        onMatch={vi.fn()}
      />
    );

    expect(buttons()).toEqual([
      ['Favorites1', 'false'],
      ['fx2', 'true'],
      ['rates1', 'false'],
      ['Clear', null],
    ]);
    // One tag picked needs no Any or All
    expect(container.querySelector('[aria-label="Match"]')).toBeNull();

    act(() =>
      container.querySelector<HTMLButtonElement>('[data-tag="rates"]')!.click()
    );
    expect(onToggle).toHaveBeenCalledWith('rates');
  });

  it('clears the tags picked, and has Any and All with several picked', async () => {
    const onClear = vi.fn();
    const onMatch = vi.fn();
    await render(
      <TagChipBar
        counts={COUNTS}
        selectedTags={['fx', 'rates']}
        tagMatch="any"
        onToggle={vi.fn()}
        onClear={onClear}
        onMatch={onMatch}
      />
    );

    const clear = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Clear'
    )!;
    act(() => clear.click());
    expect(onClear).toHaveBeenCalled();

    const match = (value: string) =>
      container.querySelector<HTMLInputElement>(
        `[aria-label="Match"] input[value="${value}"]`
      )!;
    expect(match('any').checked).toBe(true);
    act(() => match('all').click());
    expect(onMatch).toHaveBeenCalledWith('all');
  });

  it("gives the focus to the bar's first chip as Clear goes", async () => {
    function Bar() {
      const [selected, setSelected] = useState(['fx']);
      return (
        <TagChipBar
          counts={COUNTS}
          selectedTags={selected}
          tagMatch="any"
          onToggle={vi.fn()}
          onClear={() => setSelected([])}
          onMatch={vi.fn()}
        />
      );
    }
    await render(<Bar />);

    const clear = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Clear'
    )!;
    clear.focus();
    act(() => clear.click());
    // The focus falls to the page as Clear goes, and is given back within a moment
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
    });

    expect(clear.isConnected).toBe(false);
    const first = container.querySelector('[data-tag]');
    expect(first?.textContent).toBe('Favorites1');
    expect(document.activeElement).toBe(first);
  });

  it('is left out where the list has no tags', async () => {
    await render(
      <TagChipBar
        counts={[]}
        selectedTags={[]}
        tagMatch="any"
        onToggle={vi.fn()}
        onClear={vi.fn()}
        onMatch={vi.fn()}
      />
    );

    expect(container.querySelector('[data-testid="tag-chip-bar"]')).toBeNull();
  });
});

describe("a tag chip on a dagboard's card", () => {
  it("toggles its tag without following the card's link", async () => {
    const onToggle = vi.fn();
    const followed = vi.fn();
    await render(
      <a href="/dagboards/prices" onClick={followed}>
        <TagChip tag="fx" picked={false} onToggle={onToggle} />
      </a>
    );

    const chip = container.querySelector<HTMLButtonElement>('[data-tag="fx"]')!;
    expect(chip.type).toBe('button');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => {
      chip.dispatchEvent(click);
    });
    expect(onToggle).toHaveBeenCalledWith('fx');
    expect(followed).not.toHaveBeenCalled();
    expect(click.defaultPrevented).toBe(true);
  });
});

describe("a dagboard's own tag favorite", () => {
  it('shows under its name, as a tag, where the favorites show as Favorites', async () => {
    const onToggle = vi.fn();
    await render(
      <>
        <TagChip tag="favorite" picked={false} onToggle={onToggle} />
        <TagChip tag={FAVORITE_TAG} picked={false} onToggle={onToggle} />
      </>
    );

    expect(buttons().map(([text]) => text)).toEqual(['favorite', 'Favorites']);
    act(() =>
      container
        .querySelector<HTMLButtonElement>('[data-tag="favorite"]')!
        .click()
    );
    expect(onToggle).toHaveBeenCalledWith('favorite');
  });
});
