// @vitest-environment jsdom
// The picker's drags go through a throttle, whose last colour waits: a dropdown that closes
// before then sets nothing after it has gone.
import { act, forwardRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { ColorPickerDropdown } from './ColorPickerDropdown.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon({ icon }: { icon: string }, _ref) {
    return <svg data-iconify={icon} />;
  }),
}));

// The picker, whose drags the test makes by calling its onChange
let pick: ((color: string) => void) | undefined;
vi.mock('@mantine/core', async (original) => ({
  ...(await original<typeof import('@mantine/core')>()),
  ColorPicker: ({ onChange }: { onChange: (color: string) => void }) => {
    pick = onChange;
    return null;
  },
}));

beforeAll(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no matchMedia, which Mantine reads for the color scheme
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
});

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

function render(setPickerColor: (color: string) => void) {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() =>
    root!.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <ColorPickerDropdown
            pickerColor="rgba(0, 0, 0, 1)"
            setPickerColor={setPickerColor}
            handleAddColor={() => {}}
            handleRemoveColor={() => {}}
            handleEditColor={() => {}}
            handleMoveColor={() => {}}
            setColorToEditIdx={() => {}}
            colorToEditIdx={undefined}
            valuesLength={0}
            editOrNew="new"
            canRemoveColor={false}
          />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

test("a drag's last colour comes once the throttle's wait ends", () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const setPickerColor = vi.fn();
  render(setPickerColor);
  act(() => {
    pick!('rgba(1, 1, 1, 1)');
    pick!('rgba(2, 2, 2, 1)');
  });
  expect(setPickerColor.mock.calls).toEqual([['rgba(1, 1, 1, 1)']]);
  act(() => vi.advanceTimersByTime(150));
  expect(setPickerColor).toHaveBeenLastCalledWith('rgba(2, 2, 2, 1)');
});

test('a dropdown that closes during a drag sets no colour after it has gone, and leaves no timer', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const setPickerColor = vi.fn();
  render(setPickerColor);
  act(() => {
    pick!('rgba(1, 1, 1, 1)');
    pick!('rgba(2, 2, 2, 1)');
  });
  act(() => root!.unmount());
  root = undefined;
  expect(vi.getTimerCount()).toBe(0);
  vi.advanceTimersByTime(1000);
  expect(setPickerColor.mock.calls).toEqual([['rgba(1, 1, 1, 1)']]);
});
