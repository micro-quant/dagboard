// @vitest-environment jsdom
// The call panel in an AI client's frame, drawn over the runner with fake operations: the
// files start_import has the user pick, with Start only once they can be an import's and Don't,
// where Start puts the data files, a workbook or a CSV file with none, what the import
// started, the model's data files to confirm, and import_bundle's report. Then create_widget:
// the Input or Viz Brick it makes, to confirm, and what it made. And a delete from the
// hosted endpoint's account, to confirm. And the calls that went to the user's tab: what the tab
// answered for one it didn't run, and why the relay stopped one.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type { RunOperationResult } from '@microquant/contracts/mcp-app';
import { CORNER_CARDS_HEIGHT } from '@microquant/ui-core/core/overlays/corner-cards.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostBridge } from '../src/mcp-app/bridge.ts';
import { CallPanel } from '../src/mcp-app/CallPanel.tsx';
import { keptFiles } from '../src/mcp-app/import-files.ts';
import { createCalls, type Calls } from '../src/mcp-app/runner.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  window.matchMedia = vi.fn((query: string) => ({
    matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  }));
  // Spoiler watches its size
  vi.stubGlobal('ResizeObserver', class {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

/** A file as the picker gives it: jsdom's File reads no bytes, so this one reads its text's. */
function file(text: string, name: string): File {
  const picked = new File([text], name);
  Object.defineProperty(picked, 'arrayBuffer', { value: async () => new TextEncoder().encode(text).buffer });
  return picked;
}

function setUp(results: Record<string, RunOperationResult> = {}) {
  const kept = keptFiles(undefined);
  const run = vi.fn(async (name: string) => results[name] ?? { output: `${name} output`, isError: false });
  const calls = createCalls({ operations: { run }, navigate: vi.fn(), ran: { has: () => false, add: () => {} }, kept });
  return { calls, kept, run };
}

async function draw(calls: Calls) {
  await act(async () =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <CallPanel calls={calls} host="Claude" />
        </MantineEmotionProvider>
      </MantineProvider>,
    ),
  );
}

const panel = () => document.querySelector<HTMLElement>('[aria-label="dagboard.ai\'s calls"]')!;
const button = (name: string) => [...panel().querySelectorAll('button')].find((it) => it.textContent === name);
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

/** Picks `files` in the panel's file input at `index`: 0 for the code, 1 for the data files. */
async function pick(index: number, files: File[]) {
  const input = panel().querySelectorAll<HTMLInputElement>('input[type="file"]')[index]!;
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  await act(async () => void input.dispatchEvent(new Event('change', { bubbles: true })));
}

describe("the call panel's import", () => {
  it('has the user pick the code and its data files, says where they go, and starts once they can be an import', async () => {
    const started = { files: [{ name: 'sales.ipynb', bytes: 2, path: null }, { name: 'sales.csv', bytes: 4, path: 'sales/sales.csv' }], specialist: 'notebook', instructions: '' };
    const { calls, kept } = setUp({ start_import: { output: JSON.stringify(started), isError: false } });
    const starting = calls.tools.call('start_import', { files: null });
    await draw(calls);
    await settle();
    expect(panel().textContent).toContain("Pick the notebook, Python module, project's zip, Excel workbook or CSV file to import, and the data files it reads.");
    expect(button('Start')!.disabled).toBe(true);

    await pick(0, [file('{}', 'sales.ipynb')]);
    await pick(1, [file('n\n', 'sales.ipynb')]);
    expect(panel().textContent).toContain('Two files are named sales.ipynb.');
    expect(button('Start')!.disabled).toBe(true);
    await pick(1, [file('n\n1\n', 'sales.csv')]);
    expect(button('Start')!.disabled).toBe(false);
    expect(panel().textContent).toContain('Start will put its data file in your workspace, under data/sales/, in place of any there.');

    await act(async () => button('Start')!.click());
    await expect(starting).resolves.toMatchObject({ isError: false });
    await settle();
    expect((await kept.get())?.map(({ name }) => name)).toEqual(['sales.ipynb', 'sales.csv']);
    expect(panel().textContent).toContain('Importing sales.ipynb, with 1 data file in data/sales/.');
    expect(panel().querySelector('input[type="file"]')).toBeNull();
  });

  it('takes no data files with a workbook', async () => {
    const { calls } = setUp();
    void calls.tools.call('start_import', { files: null });
    await draw(calls);
    await settle();
    await pick(1, [file('n\n1\n', 'sales.csv')]);
    await pick(0, [file('PK', 'sales.xlsx')]);
    // The data files' input, which the workbook empties and disables
    const data = panel().querySelectorAll<HTMLButtonElement>('button.mantine-FileInput-input')[1]!;
    expect(data.disabled).toBe(true);
    expect(data.textContent).toBe('None: a workbook holds its data');
    expect(button('Start')!.disabled).toBe(false);
  });

  it('takes no data files with a CSV file, which is its data', async () => {
    const { calls } = setUp();
    void calls.tools.call('start_import', { files: null });
    await draw(calls);
    await settle();
    await pick(1, [file('n\n1\n', 'prices.csv')]);
    await pick(0, [file('n\n1\n', 'sales.csv')]);
    const data = panel().querySelectorAll<HTMLButtonElement>('button.mantine-FileInput-input')[1]!;
    expect(data.disabled).toBe(true);
    expect(data.textContent).toBe('None: a CSV file is its data');
    expect(button('Start')!.disabled).toBe(false);
  });

  it("asks before the model's data files go in the workspace", async () => {
    const { calls, run } = setUp();
    const starting = calls.tools.call('start_import', { files: [{ name: 'sales.py', text: 'x = 1\n' }, { name: 'sales.csv', text: 'n\n1\n' }] });
    await draw(calls);
    await settle();
    expect(panel().textContent).toContain('Import sales.py, and put its data file in your workspace, under data/sales/, in place of any there.');
    await act(async () => button('Start')!.click());
    await starting;
    expect(run).toHaveBeenCalledWith('start_import', { files: null }, { files: [expect.objectContaining({ name: 'sales.py' }), expect.objectContaining({ name: 'sales.csv' })] });
  });

  it("says when the user doesn't start it", async () => {
    const { calls, kept } = setUp();
    const starting = calls.tools.call('start_import', { files: null });
    await draw(calls);
    await settle();
    await act(async () => button("Don't")!.click());
    await expect(starting).resolves.toMatchObject({ isError: true });
    await settle();
    expect(panel().textContent).toContain("You declined it, so it didn't run.");
    await expect(kept.get()).resolves.toBeUndefined();
  });

  it("shows import_bundle's report", async () => {
    const { calls } = setUp({
      import_bundle: {
        output: '{"status":"in_review"}', isError: false,
        report: {
          dagboard: 'Sales', summary: 'Sales by region, from the notebook.', missingPackages: ['statsmodels'],
          map: [{ file: 'sales.ipynb', step: 'load', bricks: ['_private/load'], widgets: [], note: null }],
          checks: [{ step: 'load', output: 0, node: '1', status: 'matched', expected: null, actual: null, note: null }],
        },
      },
    });
    await draw(calls);
    await calls.tools.call('import_bundle', { resource_id: 'mq.dagboard.Dagboard/_root/_private/Sales' });
    await settle();
    expect(panel().querySelector('[data-testid="mcp-report-summary"]')?.textContent).toBe('Sales by region, from the notebook.');
    expect(panel().textContent).toContain(
      "Sales is imported. Of its 1 step, 1 became bricks and 0 were left out. Of its 1 check, 1 matched, 0 differed and 0 weren't checked. It needs packages no runtime has: statsmodels.",
    );
  });
});

describe("the call panel's Input and Viz Bricks", () => {
  it('asks before create_widget makes one, with Create it, and names what it made', async () => {
    const { calls, run } = setUp({
      create_widget: {
        output: JSON.stringify({ status: 'created', type: 'Sales Bars', kind: 'visualization', package: { name: '@workspace/sales-bars', version: '1.0.0' } }),
        isError: false,
      },
    });
    const creating = calls.tools.call('create_widget', { kind: 'visualization', type: 'Sales Bars' });
    await draw(calls);
    await settle();
    expect(panel().textContent).toContain('Create the Viz Brick Sales Bars in your workspace, in place of any of yours with its type.');
    expect(run).not.toHaveBeenCalled();
    await act(async () => button('Create it')!.click());
    await creating;
    await settle();
    expect(run).toHaveBeenCalledWith('create_widget', { kind: 'visualization', type: 'Sales Bars' });
    expect(panel().textContent).toContain('Created the Viz Brick Sales Bars (@workspace/sales-bars 1.0.0).');
  });
});

describe("the call panel's account", () => {
  it('asks before a delete from the account, with Delete it, which the endpoint then applies', async () => {
    const server = vi.fn(async () => ({ content: [{ type: 'text', text: '{"status":"deleted","resource_id":"Prices"}' }], isError: false }));
    const calls = createCalls({
      operations: { run: vi.fn() }, navigate: vi.fn(), ran: { has: () => false, add: () => {} }, kept: keptFiles(undefined),
      account: { server, functions: { get: vi.fn(), saveTemp: vi.fn() }, runtimes: { list: vi.fn() } },
    });
    const bridge = {
      host: {},
      toolArguments: Promise.resolve({ resource_id: 'Prices' }),
      toolResult: Promise.resolve({ content: [], structuredContent: { operation: 'delete_account_dagboard', call: 'd1', account: true }, isError: false }),
      context: () => ({}),
      updateModelContext: vi.fn(async () => undefined),
      sendMessage: vi.fn(async () => undefined),
    } as unknown as HostBridge;
    const deleting = calls.runShown(bridge);
    await draw(calls);
    await settle();
    expect(panel().textContent).toContain('Delete the dagboard Prices from your dagboard.ai account, everywhere you open it. Its bricks stay.');
    expect(server).not.toHaveBeenCalled();
    await act(async () => button('Delete it')!.click());
    await deleting;
    expect(server).toHaveBeenCalledWith('account_delete_dagboard', { resource_id: 'Prices' });
  });
});

describe("the call panel's calls from the user's tab", () => {
  it("says what the tab answered for a call it didn't run, and why the relay stopped one", async () => {
    const { calls } = setUp();
    const declined = "The user declined save_dagboard, so dagboard.ai didn't run it.";
    const bridge = {
      host: {},
      toolArguments: Promise.resolve({ dagboard_json: '{}' }),
      toolResult: Promise.resolve({ content: [{ type: 'text', text: declined }], structuredContent: { operation: 'save_dagboard', call: 's1', ranInTab: true }, isError: true }),
      context: () => ({}),
    } as unknown as HostBridge;
    await calls.runShown(bridge);
    for (const why of ['timeout', 'disconnected', 'cancelled'] as const) {
      const stopping = new AbortController();
      stopping.abort(why);
      await calls.relayed('list_dagboards', {}, { signal: stopping.signal });
    }
    await draw(calls);
    const text = panel().textContent!;
    expect(text).toContain(`It went to your dagboard.ai tab, on your own workspace, so it didn't run here. The tab answered: ${declined}`);
    expect(text).not.toContain('It ran in your dagboard.ai tab');
    expect(text).toContain("It took too long, so dagboard.ai's MCP server stopped it.");
    expect(text).toContain('The tab disconnected, so it stopped.');
    expect(text).toContain('Claude stopped it.');
  });
});

describe("the call panel's place beside the notifications", () => {
  /** Draws the panel in `corner` on a screen `width` px wide, and gives the height it keeps the notifications above. */
  async function lifted(width: number, corner?: 'left' | 'right') {
    window.matchMedia = vi.fn((query: string) => ({
      matches: Number(/max-width: (\d+)px/.exec(query)?.[1] ?? Infinity) >= width,
      media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    }));
    document.documentElement.style.removeProperty(CORNER_CARDS_HEIGHT);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 120 } as DOMRect);
    await act(async () =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <CallPanel calls={setUp().calls} host="Claude" corner={corner} />
          </MantineEmotionProvider>
        </MantineProvider>,
      ),
    );
    await settle();
    return document.documentElement.style.getPropertyValue(CORNER_CARDS_HEIGHT);
  }

  afterEach(() => {
    act(() => root.render(<></>));
    vi.restoreAllMocks();
  });

  it('lifts the notifications above it at the bottom left of a screen too narrow for both, as a conversation is', async () => {
    expect(await lifted(700)).toBe('132px');
  });

  it("leaves the notifications in their corner at the bottom left of a screen wide enough for both", async () => {
    expect(await lifted(1280)).toBe('');
  });

  it('lifts them at the bottom right on any screen', async () => {
    expect(await lifted(1280, 'right')).toBe('132px');
  });
});
