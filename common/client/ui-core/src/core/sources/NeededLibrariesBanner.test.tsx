// @vitest-environment jsdom
// The banner over a dagboard that pins git libraries the user hasn't trusted: what it says
// of each, where their code is, and the confirmation that trusts one, which the backend records and
// which reads the dagboard's bricks again.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import type { Backend } from '@microquant/api-core';
import type { NeededLibrary } from '@microquant/contracts/sources';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendProvider } from '../backend/BackendProvider.tsx';
import {
  libraryCodeUrl,
  NeededLibrariesBanner,
  neededLibraryText,
} from './NeededLibrariesBanner.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const RATES: NeededLibrary = { repo: 'github.com/acme/rates', commit: A, bricks: ['fx.convert', 'fx.invert'], kept: false };
const MODELS: NeededLibrary = { repo: 'gitlab.com/acme/models', commit: B, bricks: ['ols'], kept: true };

describe('neededLibraryText and libraryCodeUrl', () => {
  it('name a library at its short commit with its bricks, and its code on its host', () => {
    expect(neededLibraryText(RATES)).toBe('github.com/acme/rates at aaaaaaa, for fx.convert and fx.invert');
    expect(libraryCodeUrl(RATES)).toBe(`https://github.com/acme/rates/tree/${A}`);
    expect(libraryCodeUrl(MODELS)).toBe(`https://gitlab.com/acme/models/-/tree/${B}`);
  });
});

describe('NeededLibrariesBanner', () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;
  const trustGitVersion = vi.fn(async () => {});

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
    queryClient = new QueryClient();
    trustGitVersion.mockClear();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const render = (libraries: NeededLibrary[]) =>
    act(() =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <BackendProvider backend={{ workspaceSources: { trustGitVersion } } as unknown as Backend}>
            <MantineProvider>
              <NeededLibrariesBanner dagboard="Pricing" libraries={libraries} />
            </MantineProvider>
          </BackendProvider>
        </QueryClientProvider>
      )
    );
  const byTestId = (testId: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
  // The confirmation's error, not the banner, which is an alert too
  const trustError = () => document.querySelector('[role="dialog"] [role="alert"]')?.textContent;

  it('names each library, and says the dagboard opens read-only until the user trusts them', () => {
    render([RATES, MODELS]);
    const [banner] = byTestId('needed-libraries');
    expect(banner?.textContent).toContain('2 libraries to review');
    expect(banner?.textContent).toContain("Pricing uses Logic Bricks from libraries you haven't trusted, so it opens read-only");
    expect(byTestId('needed-library').map((row) => row.textContent)).toEqual([
      expect.stringContaining('github.com/acme/rates at aaaaaaa, for fx.convert and fx.invert'),
      expect.stringContaining('gitlab.com/acme/models at bbbbbbb, for ols'),
    ]);
    render([MODELS]);
    expect(byTestId('needed-libraries')[0]?.textContent).toContain('A library to review');
  });

  it('trusts a library once the user confirms, and reads what waited on it again', async () => {
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    render([RATES, MODELS]);
    act(() => byTestId('trust-library')[1]!.click());
    expect(document.body.textContent).toContain('Trust gitlab.com/acme/models at bbbbbbb?');
    expect(document.body.textContent).toContain('The workspace has its files already, so it runs offline.');
    expect(trustGitVersion).not.toHaveBeenCalled();
    await act(async () => byTestId('trust-library-confirm')[0]!.click());
    expect(trustGitVersion).toHaveBeenCalledWith({ repo: MODELS.repo, commit: B });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['needed-libraries'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['function'] });
  });

  it('keeps the confirmation open until the trust ends, which Cancel, the close button and Escape wait for', async () => {
    let finish = () => {};
    trustGitVersion.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    render([RATES]);
    act(() => byTestId('trust-library')[0]!.click());
    await act(async () => byTestId('trust-library-confirm')[0]!.click());

    const dialog = document.querySelector<HTMLElement>('.mantine-Modal-content')!;
    const cancel = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!;
    const close = dialog.querySelector<HTMLButtonElement>('.mantine-Modal-close')!;
    expect(cancel.disabled).toBe(true);
    expect(close.disabled).toBe(true);
    act(() => cancel.click());
    act(() => close.click());
    await act(async () => dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(byTestId('trust-library-confirm')).toHaveLength(1);

    await act(async () => finish());
    expect(byTestId('trust-library-confirm')).toHaveLength(0);
  });

  it('says why a trust failed, and keeps the confirmation open', async () => {
    trustGitVersion.mockRejectedValueOnce(new Error('The workspace is full'));
    render([RATES]);
    act(() => byTestId('trust-library')[0]!.click());
    expect(document.body.textContent).toContain('The app reads its files from github.com first.');
    await act(async () => byTestId('trust-library-confirm')[0]!.click());
    expect(trustError()).toContain('The workspace is full');
    expect(byTestId('trust-library-confirm')).toHaveLength(1);
  });
  it('gives Trust and run back the focus that the browser took from it, where the trust fails', async () => {
    let fail = () => {};
    trustGitVersion.mockImplementationOnce(
      () =>
        new Promise<never>((_resolve, reject) => {
          fail = () => reject(new Error('The workspace is full'));
        })
    );
    render([RATES]);
    act(() => byTestId('trust-library')[0]!.click());
    // The modal moves the focus into itself on a timer: let it, before the user focuses Trust and run
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    const confirm = byTestId('trust-library-confirm')[0] as HTMLButtonElement;
    confirm.focus();
    await act(async () => confirm.click());
    expect(confirm.disabled).toBe(true);
    // As Chrome does to a focused button that turns disabled, which jsdom doesn't
    act(() => {
      const away = document.body.appendChild(document.createElement('button'));
      away.focus();
      away.remove();
    });
    expect(document.activeElement).toBe(document.body);

    await act(async () => fail());
    expect(trustError()).toContain('The workspace is full');
    expect(document.activeElement).toBe(confirm);
  });
});
