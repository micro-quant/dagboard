// The fixtures of the prompt's tests, prompt.test.tsx and prompt.slow.test.tsx, on the app's
// harness: the question, the AI key and where backend-worker keeps it, and the prompt, the
// assistant's panel and the Set up AI dialog, as the tests find and fill them.
import { act } from 'react';
import { expect } from 'vitest';
import { eventually, find } from './app.tsx';

export const KEY = 'sk-ant-api03-app-test-key-0123456789';
// Where backend-worker keeps it
export const STORED = 'microquant.assistant.key';
export const QUESTION = 'Show a stock’s prices, with their 20-day moving average';
export const NEW = '/dagboards/_new';

export const prompt = () => find<HTMLTextAreaElement>('textarea[aria-label="What do you want to dagboard?"]');
export const panelInput = () => document.querySelector('input[aria-label="Ask the assistant"]');
export const WAITING = 'Ready to build this. Link an AI first, and I’ll start.';

/** The assistant's panel, once it shows the question waiting for an AI, with the note and the Set up AI card under it. */
export const waitingPanel = () =>
  eventually(() => {
    const panel = document.querySelector<HTMLElement>('aside');
    expect(panel?.textContent).toContain(`${QUESTION}${WAITING}Set up AI`);
    expect(panelInput()).toBeNull();
    return panel!;
  });

/** Types `value` into the prompt, which React controls. */
export async function typeInto(textarea: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, value);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** The Set up AI dialog, once Go opens it, whose heading says what setting up is for. */
export const linkAiDialog = () =>
  eventually(() => {
    const dialog = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
      (it) => it.querySelector('.mantine-Modal-title')?.textContent === 'Set up AI to start building',
    );
    expect(dialog, 'the Set up AI dialog').toBeDefined();
    return dialog!;
  });

export const buttonIn = (dialog: HTMLElement, text: string) => [...dialog.querySelectorAll('button')].find((it) => it.textContent === text)!;
