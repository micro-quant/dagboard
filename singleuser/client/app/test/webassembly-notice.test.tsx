// @vitest-environment jsdom
// The notice when the browser runs no WebAssembly: one notice, however often the window asks for
// it, which says bricks can't run in this browser, why, and what to do.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { Notifications, notifications } from '@mantine/notifications';
import { expect, it, vi } from 'vitest';
import { showWebAssemblyNotice } from '../src/webassembly-notice.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("says once that bricks can't run in this browser, since it runs no WebAssembly, and what to do", async () => {
  // Mantine reads the color scheme
  vi.stubGlobal('matchMedia', (media: string) => ({ matches: false, media, addEventListener: () => {}, removeEventListener: () => {} }));
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  await act(async () => {
    root.render(<MantineProvider><Notifications /></MantineProvider>);
  });
  const title = "Bricks can't run in this browser";

  await act(() => showWebAssemblyNotice());
  await act(() => showWebAssemblyNotice());
  expect(document.body.textContent!.split(title)).toHaveLength(2);
  expect(document.body.textContent).toContain('This browser runs no WebAssembly, which bricks run on.');
  expect(document.body.textContent).toContain('turn that off for this site, then reload the page.');

  act(() => notifications.clean());
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
