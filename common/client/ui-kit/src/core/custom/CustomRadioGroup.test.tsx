// @vitest-environment jsdom
// A radio group named by aria-label or aria-labelledby: the name goes to the radiogroup element,
// which Mantine's Radio.Group names only from its label.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider, Radio } from '@mantine/core';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import CustomRadioGroup from './CustomRadioGroup.tsx';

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

function render(element: ReactNode) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(<MantineProvider>{element}</MantineProvider>));
}

const RADIOS = (
  <>
    <Radio value="a" label="A" />
    <Radio value="b" label="B" />
  </>
);

// The radiogroup's name, from the elements its aria-labelledby names
const groupName = () => {
  const group = document.querySelector('[role="radiogroup"]')!;
  return (group.getAttribute('aria-labelledby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent)
    .join(' ');
};

describe('CustomRadioGroup', () => {
  it("names the group by an aria-label, as its label that isn't shown, and not its wrapper", () => {
    render(
      <CustomRadioGroup value="a" aria-label="Letter">
        {RADIOS}
      </CustomRadioGroup>
    );
    expect(groupName()).toBe('Letter');
    // Mantine's Radio.Group put it on the wrapper around the group, which has no role
    expect(document.querySelector('[aria-label]')).toBeNull();
    const label = document.getElementById(
      document.querySelector('[role="radiogroup"]')!.getAttribute('aria-labelledby')!
    )!;
    expect(label.style.display).toBe('block');
  });

  it('names the group by the element its aria-labelledby names', () => {
    render(
      <>
        <p id="the-line">Pick a letter</p>
        <CustomRadioGroup value="a" aria-labelledby="the-line">
          {RADIOS}
        </CustomRadioGroup>
      </>
    );
    expect(groupName()).toBe('Pick a letter');
    expect(document.querySelectorAll('[aria-labelledby]')).toHaveLength(1);
  });

  it('names the group by its label, shown, as Radio.Group does', () => {
    render(
      <CustomRadioGroup value="a" label="Letter">
        {RADIOS}
      </CustomRadioGroup>
    );
    expect(groupName()).toBe('Letter');
  });
});
