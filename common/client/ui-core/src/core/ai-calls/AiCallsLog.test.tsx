// @vitest-environment jsdom
// The AI calls since the app opened, in Settings → AI: the total, the latest calls newest first
// with a failed one's error, and the download of them all as JSON, with a failed run's steps.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import type { AiCall } from '@microquant/api-core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendProvider } from '../backend/BackendProvider.tsx';
import { fakeBackend } from '../backend/fake-backend.ts';
import { aiCallsFileName, aiCallsJson } from './ai-calls-file.ts';
import { AiCallsLog, DownloadAiCallsButton } from './AiCallsLog.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon({ icon }: { icon: string }, _ref) {
    return <svg data-iconify={icon} />;
  }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const SENT = { instructions: 48_000, tools: 23_000, conversation: 200 };
const CALLS: AiCall[] = [
  {
    at: '2026-12-08T17:00:00.000Z',
    agent: 'The assistant',
    vendor: 'anthropic',
    model: 'claude-opus-5-5',
    tokens: { input: 10, cacheRead: 0, cacheWrite: 19_000, output: 500 },
    cost: 0.105,
    sent: SENT,
  },
  {
    at: '2026-12-08T17:01:00.000Z',
    agent: 'The notebook specialist',
    vendor: 'anthropic',
    model: 'claude-sonnet-5-5',
    tokens: { input: 200, cacheRead: 19_000, cacheWrite: 0, output: 16_000 },
    cost: 0.1624,
    sent: SENT,
    error: "The model's answer was longer than 16000 tokens",
  },
];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  globalThis.ResizeObserver = vi.fn(
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  ) as unknown as typeof ResizeObserver;
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function render(node: React.ReactNode, list?: () => Promise<AiCall[]>) {
  const backend = fakeBackend(list === undefined ? {} : { aiCalls: { list } });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await act(async () =>
    root.render(
      <MantineProvider>
        <QueryClientProvider client={client}>
          <BackendProvider backend={backend}>{node}</BackendProvider>
        </QueryClientProvider>
      </MantineProvider>
    )
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('AiCallsLog', () => {
  it("shows the calls' total, and the latest first, a failed one with its error", async () => {
    await render(<AiCallsLog />, async () => CALLS);
    expect(
      container.querySelector('[data-testid="ai-calls-total"]')?.textContent
    ).toBe(
      `2 calls, about $0.27: 210 tokens in, ${(19_000).toLocaleString()} read from the cache, ${(19_000).toLocaleString()} written to it, ${(16_500).toLocaleString()} out.`
    );
    const rows = [...container.querySelectorAll('[data-testid="ai-call"]')];
    expect(rows.map((row) => row.children[1]?.textContent)).toEqual([
      'The notebook specialist',
      'The assistant',
    ]);
    expect(rows[0]?.getAttribute('title')).toBe(
      "The model's answer was longer than 16000 tokens"
    );
    expect(
      container.querySelector('[data-testid="download-ai-calls"]')
    ).not.toBeNull();
  });

  it("shows nothing where the backend keeps no log, and says when there's no call yet", async () => {
    await render(<AiCallsLog />);
    expect(container.querySelector('[data-testid="ai-calls"]')).toBeNull();
    await render(<DownloadAiCallsButton />);
    expect(
      container.querySelector('[data-testid="download-ai-calls"]')
    ).toBeNull();

    await render(<AiCallsLog />, async () => []);
    expect(
      container.querySelector('[data-testid="ai-calls-total"]')?.textContent
    ).toBe('None yet.');
    expect(
      container.querySelector('[data-testid="download-ai-calls"]')
    ).toBeNull();
  });

  it('downloads the calls as JSON, with the failed run it was asked from', async () => {
    const created: Blob[] = [];
    URL.createObjectURL = vi.fn((blob: Blob) => {
      created.push(blob);
      return 'blob:log';
    });
    URL.revokeObjectURL = vi.fn();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    const run = {
      what: 'Convert BBDXY.ipynb',
      steps: [{ agent: 'notebook', operation: 'analyze_code', target: 'BBDXY.ipynb' }],
      error: "The model's answer was longer than 16000 tokens",
    };
    await render(<DownloadAiCallsButton run={run} />, async () => CALLS);
    await act(async () =>
      (
        container.querySelector(
          '[data-testid="download-ai-calls"]'
        ) as HTMLButtonElement
      ).click()
    );
    expect(click).toHaveBeenCalledTimes(1);
    // jsdom's Blob has no text(), which FileReader stands in for
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsText(created[0]!);
    });
    const file = JSON.parse(text) as {
      total: { cost: number };
      run: unknown;
      calls: AiCall[];
    };
    expect(file.total.cost).toBeCloseTo(0.2674);
    expect(file.run).toEqual(run);
    expect(file.calls).toEqual(CALLS);
  });
});

describe('the file', () => {
  it('is named by the local time, and ends with a line break', () => {
    const now = new Date(2026, 11, 8, 9, 5);
    expect(aiCallsFileName(now)).toBe('dagboard-ai-calls-2026-12-08-0905.json');
    expect(aiCallsJson([], now)).toMatch(/\n$/);
  });
});
