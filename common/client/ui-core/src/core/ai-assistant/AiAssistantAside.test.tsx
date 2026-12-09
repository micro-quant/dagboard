// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and the router read.
import { act, forwardRef } from 'react';
import { AppShell, MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { notifications } from '@mantine/notifications';
import {
  Code,
  errorResponse,
  type AssistantCredits,
  type ChatMessageJson,
  type CodeImport,
  type CodeImportOperation,
  type CodeImportResult,
} from '@microquant/api-core';
import {
  AI_KEY_ERROR_DOMAIN,
  AI_KEY_REFUSED,
  AI_TOOLS_FAILED,
} from '@microquant/contracts/assistant';
import { FAKE_RATE_CARD } from '@microquant/contracts/managed-ai-testing';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { createRoot, type Root } from 'react-dom/client';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest';
import { create } from 'zustand';

import type { DefaultAppearance } from '../appearance/Appearance.types.ts';
import { AppearanceContext } from '../appearance/AppearanceProvider.tsx';
import { BackendProvider } from '../backend/BackendProvider.tsx';
import { fakeBackend, type FakePorts } from '../backend/fake-backend.ts';
import { usePanelConversion } from '../code-import/usePanelConversion.ts';
import useOverlayStore from '../hooks/useOverlayStore.ts';
import {
  ShellSlotsProvider,
  type ShellSlots,
} from '../layouts/main-layout/ShellSlots.tsx';
import type { Scope } from '../tenant/scope.ts';
import { TenantProvider } from '../tenant/TenantProvider.tsx';
import { createMutationStore } from '../utils/createMutationStore.ts';
import { queryClient as appQueryClient } from '../utils/queryClient.tsx';
import { aiDisclosure, AiAssistantAside } from './AiAssistantAside.tsx';
import { creditsText, formatCredits, planModels } from './credits/credits.ts';
import { useAssistantCreditsStore } from './credits/useAssistantCredits.ts';
import { useConvertInAssistant } from './hooks/useAskAssistant.ts';
import useAiChatStore from './store/useAiChatStore.ts';
import { useAssistantPageStore } from './store/useAssistantPageStore.ts';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// A scope with no orgs, as the single-user edition provides it
const NO_ORGS: Scope = {
  org: 'local',
  rootOrg: 'local',
  privateBucket: 'mine',
  links: {
    home: () => '/',
    dashboards: () => '/dashboards',
    dashboard: (_org, bucket, dashboardId) =>
      `/dashboards/${bucket}/${dashboardId}`,
    storedDashboard: (_org, bucket, dashboardId) =>
      `/dashboards/${bucket}/${dashboardId}`,
    function: (fnInfo) => `/functions/${fnInfo.bucket}/${fnInfo.name}`,
    pagePath: (pathname) => pathname,
  },
};

// The answers show the edition's logo
const DEFAULTS: DefaultAppearance = {
  fields: [],
  branding: {
    name: 'Edition',
    title: 'Edition',
    logo: { light: '/light.svg', dark: '/dark.svg' },
  },
};

const NO_KEY = 'The assistant needs your AI key. Add it in the settings.';

// The edition's setup dialog, which the panel doesn't show
const SETUP_DIALOG = { title: 'Link AI', Form: () => null };

let container: HTMLDivElement;
let root: Root;

// Whether the panel is shown, as the shell mounts it only then
const usePanelShown = create<{ shown: boolean }>(() => ({ shown: true }));
const Panel = () =>
  usePanelShown((state) => state.shown) ? <AiAssistantAside /> : null;

beforeEach(() => {
  // The panel's scroll area watches its size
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
  }));
  useAiChatStore.setState({
    thread: undefined,
    org: undefined,
    threadTooLong: false,
    pendingQuestion: undefined,
    pendingNote: undefined,
  });
  usePanelShown.setState({ shown: true });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  usePanelConversion.getState().clear();
  useOverlayStore.setState({ activeOverlay: null });
  useAssistantCreditsStore.setState({
    model: undefined,
    costs: {},
    ranOutIn: undefined,
  });
});

/** Renders the assistant's panel with the edition's slots, over a backend made of the given ports. */
async function renderPanel(
  slots: ShellSlots,
  ports: FakePorts = {},
  queryClient = new QueryClient(),
  scope: Scope = NO_ORGS
) {
  const store = createMutationStore(
    {},
    async (state) => state,
    async () => ({})
  );
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <AppShell>
          <Panel />
          <button>Elsewhere</button>
        </AppShell>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });

  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <TenantProvider scope={scope}>
              <BackendProvider backend={fakeBackend(ports)}>
                <ShellSlotsProvider slots={slots}>
                  <AppearanceContext.Provider
                    value={{ store, defaults: DEFAULTS, reload: () => {} }}
                  >
                    <RouterProvider router={router} />
                  </AppearanceContext.Provider>
                </ShellSlotsProvider>
              </BackendProvider>
            </TenantProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      </QueryClientProvider>
    );
    await router.load();
  });
  return router;
}

const questionInput = () =>
  container.querySelector<HTMLInputElement>(
    'input[aria-label="Ask the assistant"]'
  );

/** Types the question into the panel's input, and presses Enter, with `init`'s other keys. */
function ask(question: string, init: KeyboardEventInit = {}) {
  const input = questionInput()!;
  act(() => {
    // React tracks the value it last set, so the change goes through the native setter
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )!.set!.call(input, question);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => {
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...init })
    );
  });
}

/** What `check` returns once it passes, letting the calls settle and the panel render in between. */
function eventually<T>(check: () => T): Promise<T> {
  return vi.waitFor(async () => {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    return check();
  });
}

/** The titles and messages of the notifications shown, once `count` have been. */
async function shownNotifications(
  show: MockInstance<typeof notifications.show>,
  count: number
) {
  // The panel updates as the calls settle
  await act(() => vi.waitFor(() => expect(show).toHaveBeenCalledTimes(count)));
  return show.mock.calls.map(([{ title, message }]) =>
    message === undefined ? [title] : [title, message]
  );
}

describe("the assistant's panel", () => {
  it("shows the edition's setup in place of the input until the edition says it's ready", async () => {
    let ready = false;
    const slots: ShellSlots = {
      assistantSetup: {
        useReady: () => ready,
        Setup: () => <p>Add your AI key</p>,
        dialog: SETUP_DIALOG,
      },
    };

    await renderPanel(slots);
    expect(container.textContent).toContain('Add your AI key');
    expect(questionInput()).toBeNull();

    ready = true;
    await renderPanel({ ...slots });
    expect(container.textContent).not.toContain('Add your AI key');
    expect(questionInput()).not.toBeNull();
  });

  it("shows a question asked from elsewhere waiting, with the asker's note and the edition's setup under it, until it's ready", async () => {
    const createThread = vi.fn();
    const slots: ShellSlots = {
      assistantSetup: {
        useReady: () => false,
        Setup: () => <p data-testid="setup">Link AI</p>,
        dialog: SETUP_DIALOG,
      },
    };
    act(() =>
      useAiChatStore
        .getState()
        .askInNewThread('Show the prices of a stock', 'Ready to build this.')
    );

    await renderPanel(slots, { assistant: { createThread } });
    const question = await eventually(() => {
      const shown = [...container.querySelectorAll('p')].find(
        (it) => it.textContent === 'Show the prices of a stock'
      );
      expect(shown).toBeDefined();
      return shown!;
    });
    const note = [...container.querySelectorAll('p')].find(
      (it) => it.textContent === 'Ready to build this.'
    )!;
    const setup = container.querySelector('[data-testid="setup"]')!;
    // In that order, with no input
    expect(
      question.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      note.compareDocumentPosition(setup) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(questionInput()).toBeNull();
    expect(container.textContent).not.toContain('Working on it');
    expect(createThread).not.toHaveBeenCalled();
    expect(useAiChatStore.getState().pendingQuestion).toBe(
      'Show the prices of a stock'
    );
  });

  it('asks a question asked from elsewhere once it can, in a new conversation, and once', async () => {
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-2', title: '' } });
    const ask_ = vi.fn().mockResolvedValue({
      response: { role: 'assistant', content: 'It shows prices.', id: 'a' },
    });
    const history = vi.fn().mockResolvedValue({ messages: [] });
    const ports = { assistant: { createThread, ask: ask_, history } };
    let ready = false;
    const slots: ShellSlots = {
      assistantSetup: {
        useReady: () => ready,
        Setup: () => null,
        dialog: SETUP_DIALOG,
      },
    };
    // a conversation is open, as "Explain this dagboard" asks
    useAiChatStore.setState({ thread: { id: 't-1' } });
    act(() =>
      useAiChatStore.getState().askInNewThread('Explain this dagboard')
    );

    await renderPanel(slots, ports);
    expect(createThread).not.toHaveBeenCalled();

    ready = true;
    await renderPanel({ ...slots }, ports);
    await act(() => vi.waitFor(() => expect(ask_).toHaveBeenCalled()));
    expect(createThread).toHaveBeenCalledTimes(1);
    expect(createThread.mock.calls[0]![0]).toBe('Explain this dagboard');
    expect(ask_.mock.calls[0]!.slice(0, 2)).toEqual([
      't-2',
      'Explain this dagboard',
    ]);
    expect(useAiChatStore.getState().pendingQuestion).toBeUndefined();
    expect(useAiChatStore.getState().pendingNote).toBeUndefined();
    await renderPanel({ ...slots }, ports);
    expect(createThread).toHaveBeenCalledTimes(1);
  });

  it('has a header, "Assistant", with its icon', async () => {
    await renderPanel({});

    expect(container.querySelector('h2')?.textContent).toBe('Assistant');
  });

  it("says it's an AI, and that its answers may be wrong, under its input or in its place", async () => {
    const disclosure = () =>
      container.querySelector('[data-testid="assistant-disclosure"]')
        ?.textContent;
    await renderPanel({});
    expect(disclosure()).toBe(aiDisclosure());
    expect(aiDisclosure()).toMatch(/is an AI/);
    expect(aiDisclosure()).toMatch(/may be wrong/);
    // Under the input
    expect(
      questionInput()!.compareDocumentPosition(
        container.querySelector('[data-testid="assistant-disclosure"]')!
      ) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    // Before the edition is ready, with no input
    await renderPanel({
      assistantSetup: {
        useReady: () => false,
        Setup: () => <p>Add your AI key</p>,
        dialog: SETUP_DIALOG,
      },
    });
    expect(questionInput()).toBeNull();
    expect(disclosure()).toBe(aiDisclosure());
  });

  it('focuses its input once it asks a question asked from elsewhere, while it was open', async () => {
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    const ask_ = vi.fn().mockReturnValue(new Promise(() => {}));
    const history = vi.fn().mockResolvedValue({ messages: [] });
    await renderPanel({}, { assistant: { createThread, ask: ask_, history } });
    const elsewhere = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Elsewhere'
    )!;
    act(() => elsewhere.focus());
    expect(document.activeElement).toBe(elsewhere);

    act(() =>
      useAiChatStore.getState().askInNewThread('Show the prices of a stock')
    );
    await act(() => vi.waitFor(() => expect(createThread).toHaveBeenCalled()));
    expect(createThread.mock.calls[0]![0]).toBe('Show the prices of a stock');
    expect(document.activeElement).toBe(questionInput());
  });

  it('shows what an answer made, one line each, and opens the dagboard it saved, with the panel still open, reading it, the Dagboards list, the bricks it created and the function list again', async () => {
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    const answer = {
      role: 'assistant',
      content: 'Your dagboard is ready.',
      id: 'a-1',
      operations: [
        { type: 'create_function', id: 'mine/prices' },
        {
          type: 'save_dagboard',
          id: 'mq.dagboard.Dagboard/local/mine/stock-prices',
        },
        { type: 'create_function', id: 'mine/moving_average' },
      ],
    };
    const ask_ = vi.fn().mockResolvedValue({ response: answer });
    // The conversation as the backend keeps it, the answer included
    const history = vi.fn().mockResolvedValue({
      messages: [
        { role: 'user', content: 'Show the prices of a stock', id: 'q-1' },
        answer,
      ],
    });
    // An open dagboard, another one, and the Dagboards list, as the app read them
    const queryClient = new QueryClient();
    const saved = ['dashboard', 'local', 'mine', 'stock-prices'];
    const other = ['dashboard', 'local', 'mine', 'other'];
    for (const key of [saved, other, ['dashboard-search-data', 'local']]) {
      queryClient.setQueryData(key, {});
    }
    // The function list read before the answer, which leaves its bricks out, and a brick's page
    const listed = { items: {} };
    queryClient.setQueryData(['functions'], listed);
    queryClient.setQueryData(['function', 'mine/prices'], {});
    queryClient.setQueryData(['function', 'mine/other'], {});
    const router = await renderPanel(
      {},
      { assistant: { createThread, ask: ask_, history } },
      queryClient
    );

    ask('Show the prices of a stock');
    const lines = await eventually(() => {
      const shown = container.querySelector(
        '[data-testid="assistant-operations"]'
      );
      expect(shown).not.toBeNull();
      return [...shown!.children];
    });
    expect(lines.map((line) => line.textContent)).toEqual([
      'Created the Logic Brick prices',
      'Saved the dagboard stock-prices',
      'Created the Logic Brick moving_average',
    ]);
    expect(
      lines.map((line) => line.querySelector('a')?.getAttribute('href'))
    ).toEqual([
      '/functions/mine/prices',
      '/dashboards/mine/stock-prices',
      '/functions/mine/moving_average',
    ]);
    expect(container.textContent).toContain('Your dagboard is ready.');
    // The dagboard, though a brick came after it
    await eventually(() =>
      expect(router.state.location.pathname).toBe(
        '/dashboards/mine/stock-prices'
      )
    );
    expect(container.querySelector('h2')?.textContent).toBe('Assistant');
    const invalidated = (key: string[]) =>
      queryClient.getQueryState(key)?.isInvalidated;
    expect(invalidated(saved)).toBe(true);
    expect(invalidated(['dashboard-search-data', 'local'])).toBe(true);
    expect(invalidated(other)).toBe(false);
    expect(queryClient.getQueryData(['functions'])).not.toBe(listed);
    expect(invalidated(['function', 'mine/prices'])).toBe(true);
    expect(invalidated(['function', 'mine/other'])).toBe(false);
  });

  it('shows each Input and Viz Brick an answer made once, opening the dagboard it saved', async () => {
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    const answer = {
      role: 'assistant',
      content: 'Done.',
      id: 'a-widgets',
      operations: [
        { type: 'create_widget', id: 'visualization/Sales Bars' },
        { type: 'create_widget', id: 'input/Count Field' },
        { type: 'create_widget', id: 'visualization/Sales Bars' },
        {
          type: 'save_dagboard',
          id: 'mq.dagboard.Dagboard/local/mine/sales',
        },
      ],
    };
    const history = vi.fn().mockResolvedValue({
      messages: [{ role: 'user', content: 'Chart my sales', id: 'q-1' }, answer],
    });
    const router = await renderPanel(
      {},
      {
        assistant: {
          createThread,
          ask: vi.fn().mockResolvedValue({ response: answer }),
          history,
        },
      }
    );

    ask('Chart my sales');
    const lines = await eventually(() => {
      const shown = container.querySelector(
        '[data-testid="assistant-operations"]'
      );
      expect(shown).not.toBeNull();
      return [...shown!.children];
    });
    expect(lines.map((line) => line.textContent)).toEqual([
      'Created the Viz Brick Sales Bars',
      'Created the Input Brick Count Field',
      'Saved the dagboard sales',
    ]);
    expect(
      lines.map((line) => line.querySelector('a')?.getAttribute('href'))
    ).toEqual([
      '/dashboards/mine/sales',
      '/dashboards/mine/sales',
      '/dashboards/mine/sales',
    ]);
    await eventually(() =>
      expect(router.state.location.pathname).toBe('/dashboards/mine/sales')
    );
  });

  it('reads the dagboard an answer saved, and opens it, as the answer comes, though the panel was closed, and not again when it opens', async () => {
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-closed', title: '' } });
    let answer: (value: unknown) => void = () => {};
    const ask_ = vi.fn().mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    const history = vi.fn().mockResolvedValue({ messages: [] });
    // The app's client, which the answer is written to, so that the panel, opened again, shows it
    const saved = ['dashboard', 'local', 'mine', 'closed-sales'];
    appQueryClient.setQueryData(saved, {});
    const router = await renderPanel(
      {},
      { assistant: { createThread, ask: ask_, history } },
      appQueryClient
    );

    ask('Chart my sales');
    await eventually(() => expect(ask_).toHaveBeenCalled());
    act(() => usePanelShown.setState({ shown: false }));
    await act(async () => {
      answer({
        response: {
          role: 'assistant',
          content: 'Done.',
          id: 'a-closed',
          operations: [
            {
              type: 'save_dagboard',
              id: 'mq.dagboard.Dagboard/local/mine/closed-sales',
            },
          ],
        },
      });
    });
    await eventually(() =>
      expect(router.state.location.pathname).toBe(
        '/dashboards/mine/closed-sales'
      )
    );
    expect(appQueryClient.getQueryState(saved)?.isInvalidated).toBe(true);

    // The user moves on, and opens the panel again, on the answer
    await act(() => router.navigate({ to: '/elsewhere' }));
    act(() => usePanelShown.setState({ shown: true }));
    await eventually(() => expect(container.textContent).toContain('Done.'));
    expect(router.state.location.pathname).toBe('/elsewhere');
    appQueryClient.clear();
  });

  it('takes questions when the edition supplies no setup, and asks for a change once the conversation starts', async () => {
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    const ask_ = vi.fn().mockReturnValue(new Promise(() => {}));
    // The conversation as the backend keeps it, the question asked
    const history = vi.fn().mockResolvedValue({
      messages: [
        { role: 'user', content: 'Show the prices of a stock', id: 'q-1' },
      ],
    });
    await renderPanel({}, { assistant: { createThread, ask: ask_, history } });

    expect(questionInput()?.placeholder).toBe('Ask the assistant');
    expect(document.activeElement).toBe(questionInput());
    ask('Show the prices of a stock');
    await eventually(() =>
      expect(container.textContent).toContain(
        'Show the prices of a stockWorking on it'
      )
    );
    expect(questionInput()?.placeholder).toBe('Ask for a change');
    expect(questionInput()?.value).toBe('');
  });

  it('lists the chats the browser keeps, opens one to ask in again, deletes one, and starts a new one', async () => {
    const saved = [
      { id: 't-co2', title: 'Plot CO2 at Mauna Loa', updatedAt: '2026-12-08T10:00:00Z', messages: 2 },
      { id: 't-old', title: 'Sum the sales', updatedAt: '2026-12-01T10:00:00Z', messages: 2 },
    ];
    const list = vi.fn(async () => [...saved]);
    const open = vi.fn(async (id: string) => ({ id, name: '' }));
    const remove = vi.fn(async (id: string) => {
      saved.splice(saved.findIndex((chat) => chat.id === id), 1);
    });
    const history = vi.fn(async () => ({
      messages: [
        { role: 'user', content: 'Plot CO2 at Mauna Loa', id: 'q-1' },
        { role: 'assistant', content: 'Here is the CO2 dagboard.', id: 'a-1' },
      ],
    }));
    const ask_ = vi.fn().mockResolvedValue({
      response: { role: 'assistant', content: 'Now monthly.', id: 'a-2' },
      thread: { id: 't-co2' },
    });
    await renderPanel({}, { assistant: { history, ask: ask_ }, savedChats: { list, open, remove } });

    const pastChats = () => container.querySelector<HTMLButtonElement>('button[aria-label="Past chats"]')!;
    const rows = () => [...document.querySelectorAll<HTMLElement>('[data-testid="saved-chat"]')];
    act(() => pastChats().click());
    await eventually(() => expect(rows().map((row) => row.textContent)).toEqual([
      expect.stringContaining('Plot CO2 at Mauna Loa'),
      expect.stringContaining('Sum the sales'),
    ]));

    act(() => rows()[0]!.querySelector('button')!.click());
    await eventually(() => expect(container.textContent).toContain('Here is the CO2 dagboard.'));
    expect(open).toHaveBeenCalledWith('t-co2');
    ask('Make it monthly');
    await eventually(() => expect(ask_).toHaveBeenCalledTimes(1));
    expect(ask_.mock.calls[0]!.slice(0, 2)).toEqual(['t-co2', 'Make it monthly']);

    act(() => pastChats().click());
    await eventually(() => expect(rows()).toHaveLength(2));
    act(() => document.querySelector<HTMLButtonElement>('button[aria-label="Delete Sum the sales"]')!.click());
    await eventually(() => expect(rows()).toHaveLength(1));
    expect(remove).toHaveBeenCalledWith('t-old');

    act(() => [...document.querySelectorAll('button')].find((button) => button.textContent === 'New chat')!.click());
    await eventually(() => expect(container.textContent).not.toContain('Here is the CO2 dagboard.'));
    expect(useAiChatStore.getState().thread).toBeUndefined();
  });

  it('offers no past chats where the backend keeps none', async () => {
    await renderPanel({});
    expect(container.querySelector('button[aria-label="Past chats"]')).toBeNull();
  });

  it("starts a new conversation after switching org, showing and continuing none of the other org's", async () => {
    const inOrg = (org: string): Scope => ({
      ...NO_ORGS,
      org,
      rootOrg: org,
    });
    const createThread = vi
      .fn()
      .mockResolvedValueOnce({ thread: { id: 't-acme', title: '' } })
      .mockResolvedValueOnce({ thread: { id: 't-globex', title: '' } });
    const ask_ = vi.fn().mockResolvedValue({
      response: { role: 'assistant', content: 'Done.', id: 'a-1' },
    });
    const history = vi.fn(async (threadId: string) => ({
      messages:
        threadId === 't-acme'
          ? [
              { role: 'user', content: 'Sum the Acme sales', id: 'q-1' },
              { role: 'assistant', content: 'Acme sold 12.', id: 'a-1' },
            ]
          : [],
    }));
    const ports = { assistant: { createThread, ask: ask_, history } };
    const queryClient = new QueryClient();
    await renderPanel({}, ports, queryClient, inOrg('acme'));
    ask('Sum the Acme sales');
    await eventually(() =>
      expect(container.textContent).toContain('Acme sold 12.')
    );

    // The same panel, now in another org
    await renderPanel({}, ports, queryClient, inOrg('globex'));
    await eventually(() =>
      expect(container.textContent).not.toContain('Acme sold 12.')
    );
    expect(questionInput()?.placeholder).toBe('Ask the assistant');
    ask('Sum the sales');
    await eventually(() => expect(ask_).toHaveBeenCalledTimes(2));
    expect(createThread).toHaveBeenCalledTimes(2);
    expect(ask_.mock.calls[1]!.slice(0, 3)).toEqual([
      't-globex',
      'Sum the sales',
      'globex',
    ]);
    expect(useAiChatStore.getState()).toMatchObject({
      thread: { id: 't-globex' },
      org: 'globex',
    });
  });

  it('sends the next question only once the one before is answered, keeping it in the input until then', async () => {
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    let answer: (value: unknown) => void = () => {};
    const ask_ = vi
      .fn()
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      .mockReturnValue(new Promise(() => {}));
    const history = vi.fn().mockResolvedValue({
      messages: [
        { role: 'user', content: 'Show the prices of a stock', id: 'q-1' },
      ],
    });
    await renderPanel({}, { assistant: { createThread, ask: ask_, history } });

    ask('Show the prices of a stock');
    await eventually(() => expect(ask_).toHaveBeenCalledTimes(1));
    // Typed while the first is answered: Enter and Send wait
    ask('Then a table of them');
    const send = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Send"]'
    )!;
    expect(send.disabled).toBe(true);
    act(() => send.click());
    await eventually(() =>
      expect(container.textContent).toContain('Working on it')
    );
    expect(ask_).toHaveBeenCalledTimes(1);
    expect(questionInput()?.value).toBe('Then a table of them');

    await act(async () =>
      answer({
        response: { role: 'assistant', content: 'Here they are.', id: 'a-1' },
      })
    );
    await eventually(() => expect(send.disabled).toBe(false));
    ask('Then a table of them');
    await eventually(() => expect(ask_).toHaveBeenCalledTimes(2));
    expect(ask_.mock.calls[1]!.slice(0, 2)).toEqual([
      't-1',
      'Then a table of them',
    ]);
    expect(questionInput()?.value).toBe('');
  });

  it('puts the focus back in its input once Send sends, as Send turns disabled', async () => {
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    const ask_ = vi.fn().mockReturnValue(new Promise(() => {}));
    const history = vi.fn().mockResolvedValue({ messages: [] });
    await renderPanel({}, { assistant: { createThread, ask: ask_, history } });

    const input = questionInput()!;
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!.call(input, 'Show the prices of a stock');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const send = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Send"]'
    )!;
    act(() => send.focus());
    expect(document.activeElement).toBe(send);
    act(() => send.click());
    await eventually(() => expect(createThread).toHaveBeenCalledTimes(1));
    expect(send.disabled).toBe(true);
    expect(document.activeElement).toBe(questionInput());
  });

  it("says it's working on a question and then its answer, for screen readers, and not a conversation opened from the history", async () => {
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    let answer: (value: unknown) => void = () => {};
    const ask_ = vi
      .fn()
      .mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const question: ChatMessageJson = { role: 'user', content: 'Chart AAPL', id: 'q-1' };
    const answered: ChatMessageJson = {
      role: 'assistant',
      content: 'Here it **is**.',
      id: 'a-1',
    };
    let messages: ChatMessageJson[] = [question];
    const history = vi.fn(async () => ({ messages }));
    const queryClient = new QueryClient();
    await renderPanel({}, { assistant: { createThread, ask: ask_, history } }, queryClient);
    const status = () =>
      container.querySelector('[data-testid="assistant-status"]');
    expect(status()?.getAttribute('role')).toBe('status');
    expect(status()?.textContent).toBe('');

    ask('Chart AAPL');
    await eventually(() => expect(status()?.textContent).toBe('Working on it…'));

    // The conversation, read again, has the answer
    messages = [question, answered];
    await act(async () => answer({ response: answered }));
    await act(async () => queryClient.invalidateQueries());
    await eventually(() => expect(status()?.textContent).toBe('Here it is.'));

    // Another conversation opened from the history says nothing, nor coming back to this one
    messages = [
      { role: 'user', content: 'Older question', id: 'q-0' },
      { role: 'assistant', content: 'Older answer', id: 'a-0' },
    ];
    await act(async () => useAiChatStore.setState({ thread: { id: 't-0' } }));
    await eventually(() => expect(container.textContent).toContain('Older answer'));
    expect(status()?.textContent).toBe('');
    messages = [question, answered];
    await act(async () => useAiChatStore.setState({ thread: { id: 't-1' } }));
    await eventually(() => expect(container.textContent).toContain('Here it is.'));
    expect(status()?.textContent).toBe('');
  });

  it("says an answer's paragraphs, list items, code and table cells apart, for screen readers", async () => {
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    const question: ChatMessageJson = { role: 'user', content: 'Prices', id: 'q-1' };
    const answered: ChatMessageJson = {
      role: 'assistant',
      content:
        '## Prices\n\nTwo stocks:\n\n- AAPL\n- MSFT\n\n```python\nx = 1\ny = 2\n```\n\n| Ticker | Close |\n|---|---|\n| AAPL | 190.55 |\n\nDone.',
      id: 'a-1',
    };
    const ask_ = vi.fn().mockResolvedValue({ response: answered });
    const history = vi
      .fn()
      .mockResolvedValueOnce({ messages: [question] })
      .mockResolvedValue({ messages: [question, answered] });
    const queryClient = new QueryClient();
    await renderPanel({}, { assistant: { createThread, ask: ask_, history } }, queryClient);
    const status = () =>
      container.querySelector('[data-testid="assistant-status"]');

    ask('Prices');
    await eventually(() => expect(ask_).toHaveBeenCalledTimes(1));
    await act(async () => queryClient.invalidateQueries());
    await eventually(() =>
      expect(status()?.textContent).toBe(
        'Prices Two stocks: AAPL MSFT x = 1 y = 2 Ticker Close AAPL 190.55 Done.'
      )
    );
  });

  it('clears its "Working on it…" once a question fails, so that the next one says it again', async () => {
    vi.spyOn(notifications, 'show').mockReturnValue('');
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    const question: ChatMessageJson = { role: 'user', content: 'Chart AAPL', id: 'q-1' };
    const answered: ChatMessageJson = { role: 'assistant', content: 'Here it is.', id: 'a-1' };
    let fail: (error: unknown) => void = () => {};
    const ask_ = vi
      .fn()
      .mockResolvedValueOnce({ response: answered })
      .mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)))
      .mockReturnValue(new Promise(() => {}));
    const history = vi
      .fn()
      .mockResolvedValueOnce({ messages: [question] })
      .mockResolvedValue({ messages: [question, answered] });
    const queryClient = new QueryClient();
    await renderPanel({}, { assistant: { createThread, ask: ask_, history } }, queryClient);
    const status = () =>
      container.querySelector('[data-testid="assistant-status"]');

    ask('Chart AAPL');
    await eventually(() => expect(ask_).toHaveBeenCalledTimes(1));
    await act(async () => queryClient.invalidateQueries());
    await eventually(() => expect(status()?.textContent).toBe('Here it is.'));

    ask('Chart MSFT');
    await eventually(() => expect(status()?.textContent).toBe('Working on it…'));
    await act(async () =>
      fail(errorResponse({ code: Code.INTERNAL, message: 'Failed', details: [] }))
    );
    await eventually(() => expect(status()?.textContent).toBe(''));

    ask('Chart MSFT');
    await eventually(() => expect(status()?.textContent).toBe('Working on it…'));
  });

  it('asks about the dagboard or brick beside it, which it says above its input and over each question', async () => {
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    const ask_ = vi.fn().mockReturnValue(new Promise(() => {}));
    const asked =
      '[On the dagboard "Prices and indicators" (_private/prices)]\nAdd a 50-day average';
    // The conversation as the backend keeps it, the question asked
    const history = vi.fn().mockResolvedValue({
      messages: [{ role: 'user', content: asked, id: 'q-1' }],
    });
    act(() =>
      useAssistantPageStore.setState({
        page: {
          kind: 'dagboard',
          path: '_private/prices',
          title: 'Prices and indicators',
        },
      })
    );
    try {
      await renderPanel(
        {},
        { assistant: { createThread, ask: ask_, history } }
      );
      // A badge of what the assistant has in context: the dagboard's name, with its icon
      const badge = container.querySelector('[data-testid="assistant-page"]');
      expect(badge?.textContent).toBe('Prices and indicators');
      expect(badge?.getAttribute('aria-label')).toBe(
        'About this dagboard: Prices and indicators'
      );
      expect(badge?.getAttribute('data-kind')).toBe('dagboard');
      expect(badge?.querySelector('.mantine-Badge-section')).not.toBeNull();

      ask('Add a 50-day average');
      await eventually(() => expect(ask_).toHaveBeenCalled());
      expect(createThread.mock.calls[0]![0]).toBe(asked);
      expect(ask_.mock.calls[0]!.slice(0, 2)).toEqual(['t-1', asked]);
      // The question shows as asked, under the page it's about
      await eventually(() =>
        expect(
          container.querySelector('[data-testid="question-page"]')?.textContent
        ).toBe('About Prices and indicators')
      );
      expect(container.textContent).toContain('Add a 50-day average');
      expect(container.textContent).not.toContain('[On the dagboard');
    } finally {
      act(() => useAssistantPageStore.setState({ page: undefined }));
    }
  });

  it('shows the brick it has in context as a badge before an AI is set up, with no input', async () => {
    act(() =>
      useAssistantPageStore.setState({
        page: { kind: 'brick', path: '_private/prices.sma', title: 'prices.sma' },
      })
    );
    try {
      await renderPanel({
        assistantSetup: {
          useReady: () => false,
          Setup: () => <p data-testid="setup">Link AI</p>,
          dialog: SETUP_DIALOG,
        },
      });
      const badge = await eventually(() => {
        const found = container.querySelector('[data-testid="assistant-page"]');
        expect(found).not.toBeNull();
        return found!;
      });
      expect(badge.textContent).toBe('prices.sma');
      expect(badge.getAttribute('aria-label')).toBe('About this brick: prices.sma');
      expect(badge.getAttribute('data-kind')).toBe('brick');
      expect(container.querySelector('[data-testid="setup"]')).not.toBeNull();
      expect(questionInput()).toBeNull();
    } finally {
      act(() => useAssistantPageStore.setState({ page: undefined }));
    }
  });

  it('asks as typed, and says no page, beside none, as on the home', async () => {
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    const ask_ = vi.fn().mockReturnValue(new Promise(() => {}));
    const history = vi.fn().mockResolvedValue({ messages: [] });
    await renderPanel({}, { assistant: { createThread, ask: ask_, history } });
    expect(
      container.querySelector('[data-testid="assistant-page"]')
    ).toBeNull();

    ask('Show the prices of a stock');
    await eventually(() => expect(ask_).toHaveBeenCalled());
    expect(ask_.mock.calls[0]![1]).toBe('Show the prices of a stock');
  });

  it("doesn't ask with the Enter that confirms an input method's word, as Safari sends it after the composition ends", async () => {
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    const ask_ = vi.fn().mockReturnValue(new Promise(() => {}));
    const history = vi.fn().mockResolvedValue({ messages: [] });
    await renderPanel({}, { assistant: { createThread, ask: ask_, history } });

    ask('Show the prices', { keyCode: 229 });
    ask('Show the prices', { isComposing: true });
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(createThread).not.toHaveBeenCalled();
    expect(questionInput()?.value).toBe('Show the prices');

    ask('Show the prices of a stock');
    await eventually(() => expect(ask_).toHaveBeenCalled());
    expect(ask_.mock.calls[0]![1]).toBe('Show the prices of a stock');
  });

  it("shows the backend's message when the assistant needs something first, and the generic one otherwise", async () => {
    const show = vi.spyOn(notifications, 'show').mockReturnValue('');
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    const ask_ = vi
      .fn()
      .mockRejectedValueOnce(
        errorResponse({
          code: Code.FAILED_PRECONDITION,
          message: NO_KEY,
          details: [],
        })
      )
      .mockRejectedValueOnce(
        errorResponse({ code: Code.INTERNAL, message: 'boom', details: [] })
      );
    const history = vi.fn().mockResolvedValue({ messages: [] });

    await renderPanel({}, { assistant: { createThread, ask: ask_, history } });
    ask('Write a brick that doubles');
    expect(await shownNotifications(show, 1)).toEqual([[`Error: ${NO_KEY}`]]);

    ask('Write a brick that triples');
    expect(await shownNotifications(show, 2)).toEqual([
      [`Error: ${NO_KEY}`],
      ["Error: Couldn't answer. Try again."],
    ]);
    expect(ask_).toHaveBeenCalledTimes(2);
  });

  it("says why it couldn't answer, as the backend writes it for people, and opens the AI setup for a refused key", async () => {
    const show = vi.spyOn(notifications, 'show').mockReturnValue('');
    const open = vi.fn();
    const keyInfo = (reason: string) => [
      {
        '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
        reason,
        domain: AI_KEY_ERROR_DOMAIN,
        metadata: {},
      },
    ];
    const REFUSED = 'The AI vendor refused the key. Check it, or set another.';
    const LIMITED =
      "The AI vendor's rate limit was reached. Try again in a moment.";
    const STOPPED =
      'The assistant stopped after save_dagboard failed 3 times: no such brick';
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    const ask_ = vi
      .fn()
      .mockRejectedValueOnce(
        errorResponse({
          code: Code.UNAUTHENTICATED,
          message: REFUSED,
          details: keyInfo(AI_KEY_REFUSED),
        })
      )
      .mockRejectedValueOnce(
        errorResponse({
          code: Code.RESOURCE_EXHAUSTED,
          message: LIMITED,
          details: [],
        })
      )
      .mockRejectedValueOnce(
        errorResponse({
          code: Code.INTERNAL,
          message: STOPPED,
          details: keyInfo(AI_TOOLS_FAILED),
        })
      );
    const history = vi.fn().mockResolvedValue({ messages: [] });
    await renderPanel(
      {
        assistantSetup: {
          useReady: () => true,
          Setup: () => null,
          dialog: SETUP_DIALOG,
          open,
        },
      },
      { assistant: { createThread, ask: ask_, history } }
    );

    ask('Write a brick that doubles');
    expect(await shownNotifications(show, 1)).toEqual([[`Error: ${REFUSED}`]]);
    await eventually(() => expect(open).toHaveBeenCalledTimes(1));

    ask('Write a brick that triples');
    await shownNotifications(show, 2);
    ask('Write a brick that quadruples');
    expect(await shownNotifications(show, 3)).toEqual([
      [`Error: ${REFUSED}`],
      [`Error: ${LIMITED}`],
      [`Error: ${STOPPED}`],
    ]);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("stops working on a question whose new conversation can't start, and gives it back to ask again", async () => {
    const show = vi.spyOn(notifications, 'show').mockReturnValue('');
    const createThread = vi
      .fn()
      .mockRejectedValueOnce(
        errorResponse({ code: Code.UNAVAILABLE, message: 'down', details: [] })
      )
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    const ask_ = vi.fn().mockReturnValue(new Promise(() => {}));
    const history = vi.fn().mockResolvedValue({ messages: [] });
    await renderPanel({}, { assistant: { createThread, ask: ask_, history } });

    ask('Make a dagboard of prices');
    expect(await shownNotifications(show, 1)).toEqual([['Error: down']]);
    await eventually(() =>
      expect(questionInput()?.value).toBe('Make a dagboard of prices')
    );
    expect(container.textContent).not.toContain('Working on it');
    expect(container.textContent).not.toContain('Make a dagboard of prices');
    expect(ask_).not.toHaveBeenCalled();

    // Enter tries again, in a new conversation
    ask('Make a dagboard of prices');
    await eventually(() => expect(ask_).toHaveBeenCalled());
    expect(createThread).toHaveBeenCalledTimes(2);
    expect(ask_.mock.calls[0]!.slice(0, 2)).toEqual([
      't-1',
      'Make a dagboard of prices',
    ]);
    expect(container.textContent).toContain('Working on it');
  });
});

describe("the panel's managed AI credits", () => {
  // A Pro org's credits: 100 of its 1,000 used
  const CREDITS: AssistantCredits = {
    plan: 'pro',
    unlimited: false,
    allowance: 1000,
    used: 100,
    balance: 900,
    available: true,
  };
  const RAN_OUT: AssistantCredits = {
    ...CREDITS,
    used: 1000,
    balance: 0,
    available: false,
  };
  const QUESTION = { id: 'q-1', role: 'user', content: 'Chart AAPL' };
  const ANSWER = { id: 'a-1', role: 'assistant', content: 'Here it is.' };
  const creditsExhausted = () =>
    errorResponse({
      code: Code.RESOURCE_EXHAUSTED,
      message: 'The org’s AI credits have run out',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
          reason: 'CREDITS_EXHAUSTED',
          domain: 'mq.ai_chat',
          metadata: {},
        },
      ],
    });

  beforeEach(() => {
    // Mantine's combobox scrolls to the option picked, which jsdom can't
    Element.prototype.scrollIntoView = vi.fn();
  });

  /** The assistant's ports, with `credits` answering each read in turn, and then the last. */
  function creditsPorts(...reads: (AssistantCredits | null)[]) {
    const credits = vi.fn(
      (_org: string): Promise<AssistantCredits | null> =>
        Promise.resolve((reads.length > 1 ? reads.shift() : reads[0]) ?? null)
    );
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    const ask_ = vi.fn().mockResolvedValue({ response: ANSWER });
    const history = vi.fn().mockResolvedValue({ messages: [QUESTION, ANSWER] });
    return { credits, ask: ask_, createThread, history };
  }

  const shown = (testId: string) =>
    container.querySelector(`[data-testid="${testId}"]`)?.textContent;
  // The text once it shows
  const shownSoon = (testId: string) =>
    eventually(() => {
      const text = shown(testId);
      expect(text).toBeDefined();
      return text;
    });
  const modelPicker = () =>
    container.querySelector<HTMLInputElement>('input[aria-label="AI model"]');

  it("shows the balance, and after an answer the balance's drop and what the answer cost", async () => {
    const assistant = creditsPorts(CREDITS, {
      ...CREDITS,
      used: 104,
      balance: 896,
    });

    await renderPanel({}, { assistant });
    expect(await shownSoon('assistant-credits')).toBe('900 credits left');
    expect(assistant.credits).toHaveBeenCalledWith('local');
    expect(shown('assistant-credits-note')).toBeUndefined();

    ask('Chart AAPL');
    expect(await shownSoon('answer-cost')).toBe('This answer used 4 credits');
    expect(shown('assistant-credits')).toBe('896 credits left');
  });

  it('shows what a quick answer cost, though it was charged before a read of the balance could land', async () => {
    // Each read lands a moment after it's made, with the credits as they are then: the question's
    // charged as soon as it's asked
    let charged = false;
    const assistant = {
      ...creditsPorts(CREDITS),
      credits: vi.fn(
        (_org: string) =>
          new Promise<AssistantCredits>((resolve) =>
            setTimeout(() =>
              resolve(
                charged ? { ...CREDITS, used: 103, balance: 897 } : CREDITS
              )
            )
          )
      ),
    };
    assistant.ask.mockImplementation(() => {
      charged = true;
      return Promise.resolve({ response: ANSWER });
    });

    await renderPanel({}, { assistant });
    expect(await shownSoon('assistant-credits')).toBe('900 credits left');

    ask('Chart AAPL');
    expect(await shownSoon('answer-cost')).toBe('This answer used 3 credits');
    expect(shown('assistant-credits')).toBe('897 credits left');
  });

  it("lists the plan's models in the picker, with their rates and what a message costs, and asks with the one picked", async () => {
    const models = planModels('pro', FAKE_RATE_CARD);
    const assistant = creditsPorts(CREDITS);

    await renderPanel({ rateCard: FAKE_RATE_CARD }, { assistant });
    const picker = await eventually(() => {
      expect(modelPicker()).not.toBeNull();
      return modelPicker()!;
    });
    // The plan's first model answers until another is picked
    expect(picker.value).toBe(models[0]!.title);
    act(() => picker.click());
    const options = await eventually(() => {
      const listed = [...document.querySelectorAll('[role="option"]')];
      expect(listed).toHaveLength(models.length);
      return listed;
    });
    const last = models.at(-1)!;
    expect(options.at(-1)!.textContent).toBe(
      `${last.title}${formatCredits(last.rates.input)} in, ` +
        `${formatCredits(last.rates.output)} out per million tokens · ` +
        `about ${creditsText(last.perMessage)} a message`
    );

    ask('Chart AAPL');
    await eventually(() => expect(assistant.ask).toHaveBeenCalledTimes(1));
    // No model is sent while none is picked: the backend's default is the plan's first
    expect(assistant.ask.mock.calls[0]).toHaveLength(4);

    act(() =>
      options.at(-1)!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    );
    await eventually(() => expect(picker.value).toBe(last.title));
    ask('And MSFT?');
    await eventually(() => expect(assistant.ask).toHaveBeenCalledTimes(2));
    expect(assistant.ask.mock.calls[1]![4]).toBe(last.id);
  });

  it('notes when less than a tenth of the allowance is left', async () => {
    await renderPanel(
      {},
      { assistant: creditsPorts({ ...CREDITS, used: 950, balance: 50 }) }
    );

    expect(await shownSoon('assistant-credits-note')).toBe(
      'Less than a tenth of this month’s AI credits is left.'
    );
    expect(shown('assistant-credits')).toBe('50 credits left');
  });

  it("offers an admin the edition's ways on once the assistant refuses a question for the credits", async () => {
    const assistant = creditsPorts(RAN_OUT);
    assistant.ask.mockRejectedValue(creditsExhausted());
    const slots: ShellSlots = {
      useAssistantCreditsOffers: () => [
        { label: 'Buy credits', to: '/billing' },
        { label: 'Use the org’s own AI engine', to: '/ai-engine' },
      ],
      AssistantCreditsNote: () => (
        <p data-testid="credits-terms">By buying, you agree to the terms.</p>
      ),
    };

    const router = await renderPanel(slots, { assistant });
    // Before a question, the balance says so, and the input stays
    expect(await shownSoon('assistant-credits-note')).toBe(
      'Your org’s AI credits have run out.'
    );
    expect(shown('assistant-credits')).toBe('0 credits left');

    ask('Chart AAPL');
    const offer = await eventually(() => {
      const ranOut = container.querySelector(
        '[data-testid="assistant-credits-ran-out"]'
      );
      expect(ranOut).not.toBeNull();
      return ranOut!;
    });
    expect(questionInput()).toBeNull();
    const buttons = [...offer.querySelectorAll('button')];
    expect(buttons.map((button) => button.textContent)).toEqual([
      'Buy credits',
      'Use the org’s own AI engine',
    ]);
    // The edition's note, under the offers
    expect(
      offer.querySelector('[data-testid="credits-terms"]')?.textContent
    ).toBe('By buying, you agree to the terms.');
    act(() => buttons[0]!.click());
    await eventually(() =>
      expect(router.state.location.pathname).toBe('/billing')
    );
  });

  it('tells a member to ask an admin once the credits run out, and takes questions again once they are bought', async () => {
    const assistant = creditsPorts(RAN_OUT);
    assistant.ask.mockRejectedValue(creditsExhausted());

    await renderPanel({ useAssistantCreditsOffers: () => [] }, { assistant });
    await eventually(() => expect(shown('assistant-credits')).toBeDefined());
    ask('Chart AAPL');
    expect(await shownSoon('assistant-credits-ran-out')).toBe(
      'Your org’s AI credits have run out.' +
        'Ask an admin of your org to buy more credits or set up the org’s own AI engine.'
    );
    expect(
      container.querySelectorAll(
        '[data-testid="assistant-credits-ran-out"] button'
      )
    ).toHaveLength(0);

    // An admin buys credits, which the panel reads when it shows again
    assistant.credits.mockResolvedValue(CREDITS);
    await renderPanel({ useAssistantCreditsOffers: () => [] }, { assistant });
    await eventually(() => expect(questionInput()).not.toBeNull());
    expect(shown('assistant-credits-ran-out')).toBeUndefined();
  });

  it("takes questions again once they're no longer charged, as with the user's own key", async () => {
    const assistant = creditsPorts(RAN_OUT);
    assistant.ask.mockRejectedValue(creditsExhausted());

    await renderPanel({}, { assistant });
    await eventually(() => expect(shown('assistant-credits')).toBeDefined());
    ask('Chart AAPL');
    await shownSoon('assistant-credits-ran-out');

    assistant.credits.mockResolvedValue(null);
    await renderPanel({}, { assistant });
    await eventually(() => expect(questionInput()).not.toBeNull());
    expect(shown('assistant-credits-ran-out')).toBeUndefined();
    expect(shown('assistant-credits')).toBeUndefined();
  });

  it("names whose credits they are, as the edition says, and runs an offer that's an action", async () => {
    const assistant = creditsPorts(RAN_OUT);
    assistant.ask.mockRejectedValue(creditsExhausted());
    const linkKey = vi.fn();
    const slots: ShellSlots = {
      assistantCreditsOwner: 'user',
      useAssistantCreditsOffers: () => [
        { label: 'Use your own AI key', onClick: linkKey },
      ],
    };

    await renderPanel(slots, { assistant });
    expect(await shownSoon('assistant-credits-note')).toBe(
      'Your AI credits have run out.'
    );
    ask('Chart AAPL');
    expect(await shownSoon('assistant-credits-ran-out')).toBe(
      'Your AI credits have run out.Use your own AI key'
    );
    act(() =>
      container
        .querySelector<HTMLButtonElement>(
          '[data-testid="assistant-credits-ran-out"] button'
        )!
        .click()
    );
    expect(linkKey).toHaveBeenCalledTimes(1);
  });

  it("says the credits don't cover a question the assistant refuses while they still read as available", async () => {
    const show = vi.spyOn(notifications, 'show').mockReturnValue('');
    const assistant = creditsPorts(CREDITS);
    assistant.ask.mockRejectedValue(creditsExhausted());

    await renderPanel({}, { assistant });
    await shownSoon('assistant-credits');
    ask('Chart AAPL');
    expect(await shownNotifications(show, 1)).toEqual([
      [
        'Error: Your org’s AI credits don’t cover this question. Pick a cheaper model, or get more credits.',
      ],
    ]);
    expect(questionInput()).not.toBeNull();
  });

  it('shows no credits for an org with its own engine, and asks without a model', async () => {
    const assistant = creditsPorts(null);

    await renderPanel({}, { assistant });
    await eventually(() => expect(assistant.credits).toHaveBeenCalled());
    ask('Chart AAPL');
    await eventually(() => expect(assistant.ask).toHaveBeenCalled());
    expect(shown('assistant-credits')).toBeUndefined();
    expect(modelPicker()).toBeNull();
    expect(assistant.ask.mock.calls[0]).toHaveLength(4);
    await eventually(() =>
      expect(container.textContent).toContain(ANSWER.content)
    );
    expect(shown('answer-cost')).toBeUndefined();
  });

  it('shows no credits on a backend without them', async () => {
    const { credits: _credits, ...assistant } = creditsPorts(CREDITS);

    await renderPanel({}, { assistant });
    ask('Chart AAPL');
    await eventually(() => expect(assistant.ask).toHaveBeenCalled());
    expect(shown('assistant-credits')).toBeUndefined();
    expect(modelPicker()).toBeNull();
  });

  it("says when the plan doesn't include the model picked, and goes back to the plan's first", async () => {
    const show = vi.spyOn(notifications, 'show').mockReturnValue('');
    const assistant = creditsPorts(CREDITS);
    assistant.ask.mockRejectedValue(
      errorResponse({
        code: Code.PERMISSION_DENIED,
        message: 'not in the plan',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
            reason: 'MODEL_NOT_IN_PLAN',
            domain: 'mq.ai_chat',
            metadata: {},
          },
        ],
      })
    );
    const models = planModels('pro', FAKE_RATE_CARD);
    act(() => useAssistantCreditsStore.getState().pick(models.at(-1)!.id));

    await renderPanel({ rateCard: FAKE_RATE_CARD }, { assistant });
    await eventually(() =>
      expect(modelPicker()?.value).toBe(models.at(-1)!.title)
    );
    ask('Chart AAPL');
    expect(await shownNotifications(show, 1)).toEqual([
      [
        'Error: Your org’s plan doesn’t include this AI model. Pick another and ask again.',
      ],
    ]);
    await eventually(() => expect(modelPicker()?.value).toBe(models[0]!.title));
  });
});

/** A file, with the arrayBuffer() jsdom's lacks. */
function file(name: string, text = '{}'): File {
  const bytes = new TextEncoder().encode(text);
  return Object.assign(new File([bytes], name), {
    arrayBuffer: async () => bytes.slice().buffer,
  });
}

const OPERATIONS: CodeImportOperation[] = [
  { agent: 'notebook', operation: 'analyze_code', target: 'sales.ipynb' },
  {
    agent: 'notebook',
    operation: 'create_function',
    target: '_private/load_sales',
  },
];

const CONVERTED: CodeImportResult = {
  answer: 'Here is your dagboard.',
  bundle: new Uint8Array([1, 2, 3]),
  report: {
    dagboard: 'Sales',
    summary: 'The monthly sales of four regions, with a forecast.',
    map: [],
    checks: [],
    missingPackages: [],
  },
};

// The edition's AI, which a test links
const useLinked = create<{ linked: boolean }>(() => ({ linked: false }));
const LINKED_SETUP: ShellSlots = {
  assistantSetup: {
    useReady: () => useLinked((state) => state.linked),
    Setup: () => <p data-testid="setup">Link AI</p>,
    dialog: SETUP_DIALOG,
  },
};

/** Has the panel convert `picked`, as the single-user prompt does with a file. */
function convertInPanel(prompt: string) {
  let convertIn!: ReturnType<typeof useConvertInAssistant>;
  function Asker() {
    convertIn = useConvertInAssistant();
    return null;
  }
  const asker = createRoot(document.createElement('div'));
  act(() => asker.render(<Asker />));
  act(() =>
    convertIn(
      {
        code: file('sales.ipynb', '{"cells": []}'),
        data: [file('sales.csv', 'month,units')],
        prompt,
      },
      'Ready to build this.'
    )
  );
  act(() => asker.unmount());
}

const texts = (selector: string) =>
  [...container.querySelectorAll(selector)].map((it) => it.textContent);

describe('a conversion asked from elsewhere', () => {
  beforeEach(() => useLinked.setState({ linked: false }));

  it("waits with its files, the note and the setup, then runs once it's ready, step by step, and its Review and import opens the review", async () => {
    let finish!: () => void;
    const convert = vi.fn<CodeImport['convert']>(
      async (_request, onOperation) => {
        for (const operation of OPERATIONS) onOperation(operation);
        await new Promise<void>((resolve) => (finish = resolve));
        return CONVERTED;
      }
    );
    useAiChatStore.setState({ thread: { id: 'earlier' } });
    convertInPanel('Forecast the sales by region');
    // A new conversation follows it
    expect(useAiChatStore.getState().thread).toBeUndefined();
    await renderPanel(LINKED_SETUP, { codeImport: { convert } });

    expect(texts('[data-testid="question-files"] span')).toEqual([
      'sales.ipynb',
      'sales.csv',
    ]);
    expect(container.textContent).toContain(
      'Forecast the sales by regionsales.ipynbsales.csvReady to build this.Link AI'
    );
    expect(questionInput()).toBeNull();
    expect(convert).not.toHaveBeenCalled();

    act(() => useLinked.setState({ linked: true }));
    await eventually(() => expect(convert).toHaveBeenCalledTimes(1));
    const [request] = convert.mock.calls[0]!;
    expect(request.code.name).toBe('sales.ipynb');
    expect(request.data.map(({ name }) => name)).toEqual(['sales.csv']);
    expect(request.prompt).toBe('Forecast the sales by region');
    await eventually(() =>
      expect(texts('[data-testid="conversion-operations"] li')).toEqual([
        'Analysed sales.ipynb',
        'Wrote the Logic Brick load_sales',
      ])
    );
    expect(container.textContent).toContain('Working on it…');
    expect(container.textContent).not.toContain('Ready to build this.');
    // Nothing to ask while it runs
    expect(questionInput()).toBeNull();

    await act(async () => finish());
    const summary = await eventually(() => {
      const shown = container.querySelector(
        '[data-testid="conversion-summary"]'
      );
      expect(shown?.textContent).toBe(
        'The monthly sales of four regions, with a forecast.'
      );
      return shown!;
    });
    expect(summary).toBeDefined();
    expect(questionInput()?.placeholder).toBe('Ask for a change');
    const review = [...container.querySelectorAll('button')].find(
      (it) => it.textContent === 'Review and import'
    )!;
    act(() => review.click());
    expect(useOverlayStore.getState().activeOverlay).toMatchObject({
      type: 'convertCode',
      handedOff: {
        prompt: 'Forecast the sales by region',
        converted: CONVERTED,
      },
    });

    // Once the review imports it, the panel offers it no more
    act(() => usePanelConversion.getState().accept());
    await eventually(() =>
      expect(container.textContent).not.toContain('Review and import')
    );
  });

  it("marks a failed operation as failed, apart from those that succeeded, and never as corrected", async () => {
    useLinked.setState({ linked: true });
    const convert = vi.fn<CodeImport['convert']>(
      async (_request, onOperation) => {
        onOperation(OPERATIONS[0]!);
        onOperation({
          ...OPERATIONS[1]!,
          error: "failed to save function: 'return' outside function",
        });
        return { answer: "I couldn't convert it: its bricks don't load." };
      }
    );
    convertInPanel('');
    await renderPanel(LINKED_SETUP, { codeImport: { convert } });
    await eventually(() =>
      expect(
        container.querySelector('[data-testid="conversion-summary"]')
          ?.textContent
      ).toBe("I couldn't convert it: its bricks don't load.")
    );

    const steps = [
      ...container.querySelectorAll('[data-testid="conversion-operations"] li'),
    ];
    expect(steps.map((it) => it.textContent)).toEqual([
      'Analysed sales.ipynb',
      "Wrote the Logic Brick load_salesFailed: failed to save function: 'return' outside function",
    ]);
    expect(steps.map((it) => it.hasAttribute('data-failed'))).toEqual([
      false,
      true,
    ]);
    expect(container.textContent).not.toContain('corrected');
    // Nothing to review, since nothing was converted
    expect(
      [...container.querySelectorAll('button')].some((it) =>
        it.textContent?.startsWith('Review')
      )
    ).toBe(false);
  });

  it("says it's working and then its summary, for screen readers, and Try again gives the focus to Cancel", async () => {
    useLinked.setState({ linked: true });
    let finish!: (result: CodeImportResult) => void;
    const convert = vi
      .fn<CodeImport['convert']>()
      .mockImplementationOnce(
        (_request, _onOperation, signal) =>
          new Promise((_resolve, reject) =>
            signal!.addEventListener('abort', () => reject(signal!.reason))
          )
      )
      .mockImplementationOnce(
        () => new Promise((resolve) => (finish = resolve))
      );
    convertInPanel('');
    await renderPanel(LINKED_SETUP, { codeImport: { convert } });
    const status = () =>
      container.querySelector('[data-testid="conversion-status"]');
    const button = (name: string) =>
      [...container.querySelectorAll('button')].find(
        (it) => it.textContent === name
      );
    await eventually(() => expect(convert).toHaveBeenCalledTimes(1));
    expect(status()?.getAttribute('role')).toBe('status');
    await eventually(() => expect(status()?.textContent).toBe('Working on it…'));

    // Cancelled, the alert says why, and the status says nothing more
    act(() => button('Cancel')!.click());
    await eventually(() => expect(button('Try again')).toBeDefined());
    expect(status()?.textContent).toBe('');

    const tryAgain = button('Try again')!;
    act(() => tryAgain.focus());
    act(() => tryAgain.click());
    await eventually(() => expect(convert).toHaveBeenCalledTimes(2));
    await eventually(() => expect(document.activeElement).toBe(button('Cancel')));
    expect(status()?.textContent).toBe('Working on it…');

    await act(async () => finish(CONVERTED));
    await eventually(() =>
      expect(status()?.textContent).toBe(
        'The monthly sales of four regions, with a forecast.'
      )
    );
  });

  it('Cancel stops it and says nothing was saved, and Try again runs it again', async () => {
    useLinked.setState({ linked: true });
    const convert = vi.fn<CodeImport['convert']>(
      (_request, _onOperation, signal) =>
        new Promise((_resolve, reject) =>
          signal!.addEventListener('abort', () => reject(signal!.reason))
        )
    );
    convertInPanel('');
    await renderPanel(LINKED_SETUP, { codeImport: { convert } });
    await eventually(() => expect(convert).toHaveBeenCalledTimes(1));
    // A prompt with no text is its files alone
    expect(texts('[data-testid="question-files"] span')).toEqual([
      'sales.ipynb',
      'sales.csv',
    ]);
    const cancel = await eventually(() => {
      const found = [...container.querySelectorAll('button')].find(
        (it) => it.textContent === 'Cancel'
      );
      expect(found).toBeDefined();
      return found!;
    });
    act(() => cancel.click());
    expect(convert.mock.calls[0]![2]!.aborted).toBe(true);
    await eventually(() =>
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        'The conversion was cancelled, and nothing was saved.'
      )
    );

    const tryAgain = [...container.querySelectorAll('button')].find(
      (it) => it.textContent === 'Try again'
    )!;
    act(() => tryAgain.click());
    await eventually(() => expect(convert).toHaveBeenCalledTimes(2));
  });

  it('says what a dear one may cost and converts once Convert is chosen, and Cancel there converts nothing', async () => {
    useLinked.setState({ linked: true });
    const convert = vi.fn<CodeImport['convert']>(async () => CONVERTED);
    const estimate = vi.fn<NonNullable<CodeImport['estimate']>>(async () => ({
      low: 1,
      high: 3.5,
    }));
    const button = (text: string) =>
      [...container.querySelectorAll('button')].find(
        (it) => it.textContent === text
      );
    convertInPanel('Forecast');
    await renderPanel(LINKED_SETUP, { codeImport: { convert, estimate } });
    await eventually(() =>
      expect(texts('[data-testid="conversion-cost"]')[0]).toContain(
        'may cost about $1.00 to $3.50'
      )
    );
    expect(estimate.mock.calls[0]![0].prompt).toBe('Forecast');
    expect(convert).not.toHaveBeenCalled();

    act(() => button('Cancel')!.click());
    await eventually(() =>
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        'The conversion was cancelled, and nothing was saved.'
      )
    );
    expect(convert).not.toHaveBeenCalled();

    // Try again asks again, and Convert runs it
    act(() => button('Try again')!.click());
    await eventually(() => expect(button('Convert')).toBeDefined());
    expect(estimate).toHaveBeenCalledTimes(2);
    act(() => button('Convert')!.click());
    await eventually(() => expect(convert).toHaveBeenCalledTimes(1));
    expect(estimate).toHaveBeenCalledTimes(2);
  });

  it('converts a cheap one without asking', async () => {
    useLinked.setState({ linked: true });
    const convert = vi.fn<CodeImport['convert']>(async () => CONVERTED);
    const estimate = vi.fn<NonNullable<CodeImport['estimate']>>(async () => ({
      low: 0.2,
      high: 0.9,
    }));
    convertInPanel('');
    await renderPanel(LINKED_SETUP, { codeImport: { convert, estimate } });
    await eventually(() => expect(convert).toHaveBeenCalledTimes(1));
    expect(texts('[data-testid="conversion-cost"]')).toEqual([]);
  });

  it("offers the edition's setup when the AI vendor refuses the key, then Try again converts the same files", async () => {
    useLinked.setState({ linked: true });
    const REFUSED = 'The AI vendor refused the key. Check it, or set another.';
    const convert = vi
      .fn<CodeImport['convert']>()
      .mockRejectedValueOnce(
        errorResponse({
          code: Code.UNAUTHENTICATED,
          message: REFUSED,
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
              reason: AI_KEY_REFUSED,
              domain: AI_KEY_ERROR_DOMAIN,
              metadata: {},
            },
          ],
        })
      )
      .mockResolvedValueOnce(CONVERTED);
    const open = vi.fn();
    convertInPanel('Forecast the sales by region');
    await renderPanel(
      { assistantSetup: { ...LINKED_SETUP.assistantSetup!, open } },
      { codeImport: { convert } }
    );
    await eventually(() =>
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        REFUSED
      )
    );
    const buttonOf = (text: string) =>
      [...container.querySelectorAll('button')].find(
        (it) => it.textContent === text
      )!;
    act(() => buttonOf('Set another key').click());
    expect(open).toHaveBeenCalledTimes(1);

    act(() => buttonOf('Try again').click());
    await eventually(() => expect(convert).toHaveBeenCalledTimes(2));
    const [first, second] = convert.mock.calls.map(([request]) => request);
    expect(second!.code.name).toBe(first!.code.name);
    expect(second!.prompt).toBe('Forecast the sales by region');
    await eventually(() =>
      expect(
        container.querySelector('[data-testid="conversion-summary"]')
          ?.textContent
      ).toBe('The monthly sales of four regions, with a forecast.')
    );
  });

  it('offers no setup when it failed for another reason', async () => {
    useLinked.setState({ linked: true });
    const convert = vi.fn<CodeImport['convert']>(async () => {
      throw new Error('The vendor is down');
    });
    const open = vi.fn();
    convertInPanel('');
    await renderPanel(
      { assistantSetup: { ...LINKED_SETUP.assistantSetup!, open } },
      { codeImport: { convert } }
    );
    await eventually(() =>
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        'The vendor is down'
      )
    );
    expect(
      [...container.querySelectorAll('button')].map((it) => it.textContent)
    ).not.toContain('Set another key');
  });

  it('says why it failed, and a question in the panel takes its place, in a new conversation', async () => {
    useLinked.setState({ linked: true });
    const convert = vi.fn<CodeImport['convert']>(async () => {
      throw new Error('The vendor is down');
    });
    const createThread = vi
      .fn()
      .mockResolvedValue({ thread: { id: 't-1', title: '' } });
    const askQuestion = vi.fn().mockReturnValue(new Promise(() => {}));
    convertInPanel('Forecast the sales by region');
    await renderPanel(LINKED_SETUP, {
      codeImport: { convert },
      assistant: { createThread, ask: askQuestion },
    });
    await eventually(() =>
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        'The vendor is down'
      )
    );

    ask('Show the prices of a stock');
    await eventually(() =>
      expect(createThread).toHaveBeenCalledWith('Show the prices of a stock')
    );
    expect(usePanelConversion.getState().conversion).toBeUndefined();
    expect(
      container.querySelector('[data-testid="question-files"]')
    ).toBeNull();
  });

  it('takes the next question, in a new conversation, after a conversion that follows a question', async () => {
    useLinked.setState({ linked: true });
    const convert = vi.fn<CodeImport['convert']>(async () => {
      throw new Error('The vendor is down');
    });
    const createThread = vi
      .fn()
      .mockResolvedValueOnce({ thread: { id: 't-1', title: '' } })
      .mockResolvedValue({ thread: { id: 't-2', title: '' } });
    const askQuestion = vi.fn().mockReturnValue(new Promise(() => {}));
    // The conversation as the backend keeps it, answered
    const history = vi.fn().mockResolvedValue({
      messages: [
        { role: 'user', content: 'Show the prices of a stock', id: 'q-1' },
        { role: 'assistant', content: 'Here they are.', id: 'a-1' },
      ],
    });
    await renderPanel(LINKED_SETUP, {
      codeImport: { convert },
      assistant: { createThread, ask: askQuestion, history },
    });
    ask('Show the prices of a stock');
    await eventually(() =>
      expect(container.textContent).toContain('Here they are.')
    );

    convertInPanel('Forecast the sales by region');
    await eventually(() =>
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        'The vendor is down'
      )
    );
    ask('Then a table of them');
    await eventually(() =>
      expect(createThread).toHaveBeenLastCalledWith('Then a table of them')
    );
    expect(createThread).toHaveBeenCalledTimes(2);
    expect(questionInput()?.value).toBe('');
  });
});
