// @vitest-environment jsdom
// The brick bar's Run and Save say why they're off, such as that the code contains errors, to the
// keyboard and screen readers too: their tooltip opens on focus, and the reasons describe them.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ToolbarButton } from '../../dashboards/toolbar/ToolbarButton.tsx';
import type { DisabledButtonState } from '../utils/disabled-buttons-util.ts';
import { WithReasons } from './BrickBar.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  // Mantine reads the color scheme through matchMedia, which jsdom lacks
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
  document.body.innerHTML = '';
});

function renderRun(state: DisabledButtonState) {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <WithReasons state={state}>
            <ToolbarButton label="Run" icon="tabler:player-play" disabled={state.isDisabled} tourId="function-run" />
          </WithReasons>
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  return container.querySelector<HTMLButtonElement>('[data-tour="function-run"]')!;
}

const description = (button: HTMLElement) =>
  (button.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent)
    .join(' ');

const tooltips = () =>
  [...document.querySelectorAll('[role="tooltip"]')].map((tip) => tip.textContent);

describe("the brick bar's reasons for a button that's off", () => {
  it('describe the button, for a screen reader', () => {
    const run = renderRun({ isDisabled: true, reasons: ['Code contains errors'] });

    expect(run.getAttribute('aria-disabled')).toBe('true');
    expect(description(run)).toBe('Code contains errors');
  });

  it('show in its tooltip once the keyboard focuses it', async () => {
    const run = renderRun({ isDisabled: true, reasons: ['Code contains errors'] });

    await act(async () => {
      run.focus();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(document.activeElement).toBe(run);
    expect(tooltips()).toContain('Code contains errors');
  });

  it('leave a button that can be used undescribed', () => {
    const run = renderRun({ isDisabled: false, reasons: [] });

    expect(run.hasAttribute('aria-describedby')).toBe(false);
  });

  it('keep the same button, and its focus, as it turns off and on again', () => {
    const run = renderRun({ isDisabled: false, reasons: [] });
    act(() => run.focus());
    expect(document.activeElement).toBe(run);

    expect(renderRun({ isDisabled: true, reasons: ['Code contains errors'] })).toBe(run);
    expect(document.activeElement).toBe(run);
    expect(description(run)).toBe('Code contains errors');

    expect(renderRun({ isDisabled: false, reasons: [] })).toBe(run);
    expect(document.activeElement).toBe(run);
    expect(run.hasAttribute('aria-describedby')).toBe(false);
  });
});
