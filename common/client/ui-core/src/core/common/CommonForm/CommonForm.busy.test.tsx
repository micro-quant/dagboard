// @vitest-environment jsdom
// A form whose Save shows it's busy, as while it saves or reads what it checks the values
// against, takes no other submit until it's done: neither Save pressed again nor Enter in a field
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UncontrolledCommonForm } from './UncontrolledCommonForm.tsx';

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
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const fields = [
  {
    label: 'Name',
    name: 'name',
    type: 'str',
    container: 'scalar',
    required: true,
  },
] as const;

function renderForm(isLoading: boolean, onSubmit: (values: unknown) => void) {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <UncontrolledCommonForm
            fields={fields}
            initialValues={{ name: 'acme' }}
            canSaveWhileClean
            isLoading={isLoading}
            onSubmit={onSubmit}
          />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

const save = () =>
  container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const form = () => container.querySelector('form')!;

describe('CommonForm while it is busy', () => {
  it('submits once Save is pressed while it is not busy', () => {
    const onSubmit = vi.fn();
    renderForm(false, onSubmit);
    act(() => save().click());
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('takes no press of Save while it is busy', () => {
    const onSubmit = vi.fn();
    renderForm(true, onSubmit);
    act(() => save().click());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('takes no Enter in a field while it is busy', () => {
    const onSubmit = vi.fn();
    renderForm(true, onSubmit);
    // Enter in a field submits the form as its first submit button would
    act(() => form().requestSubmit());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('says Save is busy to a screen reader', () => {
    renderForm(true, vi.fn());
    expect(save().getAttribute('aria-busy')).toBe('true');
  });
});
