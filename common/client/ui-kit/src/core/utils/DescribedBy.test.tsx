// @vitest-environment jsdom
// An input in a group's wrapper points at the group's error, and keeps its own description.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider, TextInput } from '@mantine/core';
import { afterEach, beforeAll, expect, test } from 'vitest';
import { describedBy } from './DescribedBy.tsx';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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
  document.body.innerHTML = '';
});

function field(ids: string | undefined, description?: string): HTMLInputElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MantineProvider>
        <TextInput
          id="amount"
          label="Amount"
          description={description}
          inputContainer={describedBy(ids)}
        />
      </MantineProvider>
    )
  );
  return host.querySelector('input')!;
}

test("the field is described by the ids given, after its own description", () => {
  expect(field('group-error').getAttribute('aria-describedby')).toBe('group-error');
  expect(field('group-error', 'In euros').getAttribute('aria-describedby')).toBe(
    'amount-description group-error'
  );
});

test('the field is as Mantine makes it, with no ids', () => {
  expect(field(undefined).hasAttribute('aria-describedby')).toBe(false);
  expect(field(undefined, 'In euros').getAttribute('aria-describedby')).toBe(
    'amount-description'
  );
  expect(field(undefined).id).toBe('amount');
});
