// @vitest-environment jsdom
// A Copy button's feedback: "Copied" said once for each press, and, where the browser refuses the
// clipboard or has none, a message said once and the text selected for the user to copy.
import { act, useRef } from 'react';
import { Button, Code, MantineProvider } from '@mantine/core';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CopyText } from './CopyText.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const REFUSED =
  "The browser didn't allow copying, so the text is selected for you to copy.";
const CODE = 'def handle(x):\n    return x\n';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // Mantine reads the color scheme, which jsdom doesn't have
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
  vi.useRealTimers();
});

function clipboard(writeText: ((text: string) => Promise<void>) | undefined) {
  Object.defineProperty(navigator, 'clipboard', {
    value: writeText ? { writeText } : undefined,
    configurable: true,
  });
}

function CopyCode() {
  return (
    <CopyText value={CODE}>
      {({ copied, copy, feedback }) => (
        <>
          <Button onClick={copy}>{copied ? 'Copied' : 'Copy code'}</Button>
          {feedback}
        </>
      )}
    </CopyText>
  );
}

function CopyShownCommands() {
  const commands = useRef<HTMLPreElement>(null);
  return (
    <>
      <Code block ref={commands} data-testid="commands">
        {CODE}
      </Code>
      <CopyText value={CODE} select={commands}>
        {({ copy, feedback }) => (
          <>
            <Button onClick={copy}>Copy the commands</Button>
            {feedback}
          </>
        )}
      </CopyText>
    </>
  );
}

async function show(element: React.ReactElement) {
  await act(async () => {
    root.render(<MantineProvider>{element}</MantineProvider>);
  });
}

async function press() {
  await act(async () => {
    container.querySelector('button')!.click();
  });
}

const status = () => container.querySelector('[role="status"]')!;
const fallback = () =>
  container.querySelector<HTMLTextAreaElement>('[data-testid="copy-fallback"]');

describe('CopyText', () => {
  it('says Copied once for each press, with a new announcement for a second press', async () => {
    const writeText = vi.fn(async () => {});
    clipboard(writeText);
    await show(<CopyCode />);
    expect(status().textContent).toBe('');

    await press();
    expect(writeText).toHaveBeenCalledWith(CODE);
    expect(container.querySelector('button')!.textContent).toBe('Copied');
    expect(status().textContent).toBe('Copied');
    const first = status().firstElementChild;

    await press();
    expect(status().textContent).toBe('Copied');
    // The region's text is a new node, so a screen reader says it again
    expect(status().firstElementChild).not.toBe(first);
    expect(fallback()).toBeNull();
  });

  it('stops saying Copied after two seconds', async () => {
    vi.useFakeTimers();
    clipboard(vi.fn(async () => {}));
    await show(<CopyCode />);
    await press();
    expect(status().textContent).toBe('Copied');
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(status().textContent).toBe('');
    expect(container.querySelector('button')!.textContent).toBe('Copy code');
  });

  it('says so when the browser refuses, and shows the text selected in a read-only field', async () => {
    clipboard(vi.fn(async () => Promise.reject(new DOMException('Denied', 'NotAllowedError'))));
    await show(<CopyCode />);
    await press();

    expect(status().textContent).toBe(REFUSED);
    expect(container.querySelector('button')!.textContent).toBe('Copy code');
    const field = fallback()!;
    expect(field.value).toBe(CODE);
    expect(field.readOnly).toBe(true);
    expect(field.getAttribute('aria-label')).toBe('Text to copy');
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(CODE.length);
  });

  it('says so where the browser has no clipboard, as on a page served without HTTPS', async () => {
    clipboard(undefined);
    await show(<CopyCode />);
    await press();

    expect(status().textContent).toBe(REFUSED);
    expect(document.activeElement).toBe(fallback());
  });

  it('a copy that works after a refused one says Copied and takes the field away', async () => {
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('Denied'))
      .mockResolvedValue(undefined);
    clipboard(writeText);
    await show(<CopyCode />);
    await press();
    expect(fallback()).not.toBeNull();

    await press();
    expect(status().textContent).toBe('Copied');
    expect(fallback()).toBeNull();
  });

  it('selects the text where the page already shows it, rather than showing it again', async () => {
    clipboard(vi.fn(async () => Promise.reject(new Error('Denied'))));
    await show(<CopyShownCommands />);
    await press();

    expect(status().textContent).toBe(REFUSED);
    expect(fallback()).toBeNull();
    const commands = container.querySelector<HTMLElement>('[data-testid="commands"]')!;
    expect(document.activeElement).toBe(commands);
    // Focusable for the selection's sake, outside the tab order
    expect(commands.tabIndex).toBe(-1);
    expect(window.getSelection()!.toString()).toBe(CODE);
  });
});
