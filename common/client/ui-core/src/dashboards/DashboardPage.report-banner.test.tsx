// @vitest-environment jsdom
// The error banner above a report: the report's page keeps its paper's width, which a phone's
// screen is narrower than, so the dagboard scrolls sideways to it. The banner keeps the width the
// dagboard's view shows, so its text wraps where it can be read.

// First, so its mock of Iconify comes before any module that imports Iconify
import { container, renderPage, waitForPage } from './DashboardPage.testing.tsx';
import { act } from 'react';
import { createMemoryHistory } from '@tanstack/react-router';
import { describe, expect, it, vi } from 'vitest';

import { fakeComputeStream } from '../core/backend/fake-compute-stream.ts';

// The view's width on a phone, as the scroll area's viewport measures it
const VIEW = 267;

// A ResizeObserver that measures only the dagboard's scroll area, at the phone's width
class PhoneViewport {
  private readonly measured: ResizeObserverCallback;
  constructor(measured: ResizeObserverCallback) {
    this.measured = measured;
  }
  observe(element: Element) {
    if (element.classList.contains('mantine-ScrollArea-viewport')) {
      queueMicrotask(() =>
        act(() =>
          this.measured(
            [{ contentRect: { width: VIEW } } as ResizeObserverEntry],
            this as unknown as ResizeObserver
          )
        )
      );
    }
  }
  unobserve() {}
  disconnect() {}
}

// The dagboard opened at `search`, its run failed, and its error banner
async function failedRun(search: string) {
  vi.stubGlobal('ResizeObserver', PhoneViewport);
  const { computeStream, calls } = fakeComputeStream();
  await renderPage(
    { computeStream },
    { history: createMemoryHistory({ initialEntries: [`/${search}`] }) }
  );
  await waitForPage(() => expect(calls).toHaveLength(1));
  act(() => calls[0]!.end(new Error('Failed to fetch')));
  await waitForPage(() =>
    expect(container.textContent).toContain("Couldn't compute the dagboard")
  );
  return {
    banner: document.querySelector<HTMLElement>(
      '#dashboard-root .mantine-Alert-root'
    )!,
    root: document.getElementById('dashboard-root')!,
  };
}

describe('the error banner above a report', () => {
  it("keeps the view's width rather than the paper's", async () => {
    const { banner, root } = await failedRun('?layout=report');

    await waitForPage(() =>
      expect(root.style.getPropertyValue('--dagboard-view-width')).toBe(
        `${VIEW}px`
      )
    );
    // Inside the view, less its margins
    expect(banner.style.maxWidth).toBe(
      'calc(var(--dagboard-view-width, 100%) - 2 * 14.4px)'
    );
  });

  it("takes the dagboard's own width outside a report", async () => {
    const { banner, root } = await failedRun('');

    expect(root.style.getPropertyValue('--dagboard-view-width')).toBe('');
    expect(banner.style.maxWidth).toBe(
      'calc(var(--dagboard-view-width, 100%) - 2 * 14.4px)'
    );
  });
});
