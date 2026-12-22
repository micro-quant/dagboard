// A local AI app uses the user's own tab: dagboard.ai's MCP server,
// @micro-quant/mcp, started from its source over stdio as an AI client starts it, with its relay on
// port 8787, the one the app connects to, which the test needs free, and its token file in a folder
// of the test's, for the app's origin. The browser turns local AI apps on, as the server isn't on
// npm yet, then the user turns on Settings → AI and pairs the tab with the code the server printed.
// Then the AI app lists the dagboards, opens one, which the tab shows, computes it, and saves an
// edit, which runs only once the user confirms it in the tab, and shows there at once. Each
// answer comes from the tab (ranInTab), so a frame the client shows runs nothing.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DEFAULT_RELAY_PORT } from '@microquant/contracts/mcp-relay';
import type { Page } from '@playwright/test';
import { LOCAL_AI_KEY } from '../src/flags.ts';
import { APP, expect, openSample, test } from './fixtures.ts';

/** The server's source, which `npm start --workspace @micro-quant/mcp` runs. */
const SERVER = join(APP, '../../mcp/src/main.ts');

interface ToolResult {
  content: { type: string; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/** The server, as an AI client talks to it over stdio, with the relay's pairing code from its log. */
class LocalServer {
  readonly code: Promise<string>;
  private readonly answers = new Map<number, (message: { result?: unknown; error?: { message: string } }) => void>();
  private nextId = 1;
  private readonly log: string[] = [];

  private readonly child: ChildProcessWithoutNullStreams;

  private constructor(child: ChildProcessWithoutNullStreams) {
    this.child = child;
    createInterface({ input: child.stdout }).on('line', (line) => {
      const message = JSON.parse(line) as { id?: number; result?: unknown; error?: { message: string } };
      if (typeof message.id === 'number') {
        this.answers.get(message.id)?.(message);
        this.answers.delete(message.id);
      }
    });
    const logged = createInterface({ input: child.stderr });
    logged.on('line', (line) => this.log.push(line));
    this.code = new Promise<string>((resolve, reject) => {
      logged.on('line', (line) => {
        const relay = /relay at ws:\/\/127\.0\.0\.1:\d+\/relay.*enter the code (\S+) in it/.exec(line);
        if (relay !== null) {
          resolve(relay[1]!);
        } else if (line.includes("relay can't listen")) {
          // Such as another copy of the server on the machine: the app connects on this port only
          reject(new Error(`The test needs port ${DEFAULT_RELAY_PORT} free for the relay: ${line}`));
        }
      });
      child.on('exit', () => reject(new Error(`The server stopped: ${this.log.join('\n')}`)));
    });
  }

  /** Starts the server for the app at `appBase`, with its token file in `folder`. */
  static start(appBase: string, folder: string): LocalServer {
    const child = spawn(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', SERVER, '--relay-port', String(DEFAULT_RELAY_PORT)], {
      env: { ...process.env, MCP_APP_BASE: appBase, MCP_RELAY_FILE: join(folder, 'relay.json'), MCP_RELAY_TIMEOUT: '120' },
    });
    return new LocalServer(child);
  }

  async request(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = this.nextId++;
    const answered = new Promise<{ result?: unknown; error?: { message: string } }>((resolve) => this.answers.set(id, resolve));
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    const { result, error } = await answered;
    if (error !== undefined) {
      throw new Error(error.message);
    }
    return result;
  }

  /** Calls the tool `name`, as the model does. */
  call(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
    return this.request('tools/call', { name, arguments: args }) as Promise<ToolResult>;
  }

  stop(): void {
    this.child.kill();
  }
}

/** The answer's text, once it ran in the tab. */
function ranInTab(result: ToolResult): string {
  expect(result.structuredContent).toMatchObject({ ranInTab: true });
  const text = result.content.map(({ text }) => text).join('\n');
  expect(result.isError, text).toBeFalsy();
  return text;
}

/** Opens Settings → AI from the rail's gear, as a dagboard's page shows the sidebar, picks the way of an AI app on this computer, and returns its part. */
async function openAiClients(page: Page) {
  await page.getByTestId('sidebar-rail').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^AI/ }).click();
  const section = page.getByTestId('settings-section');
  await expect(section.getByRole('heading', { name: 'AI', exact: true })).toBeVisible();
  await section.locator('[data-way="ai-to-dagboard"]').click();
  return section.locator('#settings-part-ai-to-dagboard');
}

const TITLE = 'Made-up daily prices';
const EDITED = 'Daily prices, retitled by an AI app';

test('a local AI app pairs with the tab, lists the dagboards, opens one, computes it, and saves an edit the user confirms, which shows at once', async ({ page, baseURL }) => {
  const folder = mkdtempSync(join(tmpdir(), 'mq-relay-'));
  const server = LocalServer.start(baseURL!, folder);
  try {
    await server.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } });
    await page.addInitScript((key) => localStorage.setItem(key, 'on'), LOCAL_AI_KEY);
    await openSample(page, 'prices-and-indicators');
    // Its path alone: the layout in its query follows the dagboard's width as it shows, which a later
    // open can measure otherwise, as WebKit's reopen picks lg where the first open had xl
    const dagboardPath = new URL(page.url()).pathname;

    // Pairing, the first time
    const section = await openAiClients(page);
    await expect(section.getByText('The browser may ask to let dagboard.ai reach devices on the local network', { exact: false })).toBeVisible();
    await expect(section.getByText(`Connects only to ws://127.0.0.1:${DEFAULT_RELAY_PORT}/relay`, { exact: false })).toBeVisible();
    // Mantine 9 lays the switch's input over it and its label
    await section.getByRole('switch', { name: 'Let local AI apps use this workspace' }).click();
    await expect(section.getByRole('switch', { name: 'Let local AI apps use this workspace' })).toBeChecked();
    await expect(section.getByTestId('local-ai-state')).toHaveAttribute('data-state', 'unpaired');
    await section.getByRole('textbox', { name: 'Pairing code' }).fill(await server.code);
    await section.getByRole('button', { name: 'Pair', exact: true }).click();
    await expect(section.getByTestId('local-ai-state')).toHaveAttribute('data-state', 'connected');
    await page.keyboard.press('Escape');
    // The sidebar's foot has the AI app in Set up AI's place, and the calls' panel waits for a call.
    // A dagboard's page opens with the rail, where the AI app is an icon named for it
    const rail = page.getByTestId('sidebar-rail');
    await expect(rail.getByRole('button', { name: 'AI app', exact: true })).toBeVisible();
    await expect(rail.getByRole('button', { name: 'Set up AI', exact: true })).toHaveCount(0);
    // The expanded sidebar's card also says it's connected
    const aiApp = page.getByTestId('sidebar').getByRole('button', { name: /^AI app/ });
    const panel = page.getByRole('status', { name: "dagboard.ai's calls" });
    await expect(panel).toHaveCount(0);

    // Reads go through with no prompt
    const { dagboards } = JSON.parse(ranInTab(await server.call('list_dagboards'))) as { dagboards: string[] };
    // As the model writes refs
    const id = dagboards.find((dagboard) => dagboard === 'Prices and indicators');
    expect(id, JSON.stringify(dagboards)).toBeDefined();
    await expect(panel.getByText('AI app connected')).toBeVisible();

    // A new page connects again, and its panel waits for its first call. The device keeps the
    // assistant open from an earlier visit, which the dagboards' page keeps away: the dagboard the
    // AI app opens doesn't bring it up, nor does the save the user confirms there
    await page.evaluate(() => localStorage.setItem('drawer-right-state', 'open'));
    await page.goto('/dagboards');
    await expect(aiApp).toContainText('Connected');
    const dagboard = JSON.parse(ranInTab(await server.call('get_dagboard', { resource_id: id }))) as Record<string, unknown>;
    await expect(page).toHaveURL((url) => url.pathname === dagboardPath);
    await expect(page.getByText(TITLE, { exact: true })).toBeVisible();
    const robot = page.locator('[data-tour="dagboard-toolbar"]').getByRole('button', { name: 'Open AI assistant' });
    await expect(robot).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('main-aside')).not.toBeInViewport();

    const computed = ranInTab(await server.call('compute_dag', { dagboard_json: JSON.stringify(dagboard) }));
    expect(computed.length).toBeGreaterThan(0);

    // Past the panel's height the calls scroll, and the latest shows, with what it asks of the user,
    // also once the panel comes back after Close
    for (let read = 0; read < 10; read += 1) {
      ranInTab(await server.call('list_dagboards'));
    }
    await panel.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(panel).toHaveCount(0);

    // A write waits for the user in the tab
    const edited = JSON.stringify(dagboard).replace(JSON.stringify(TITLE), JSON.stringify(EDITED));
    expect(edited).toContain(EDITED);
    const saving = server.call('save_dagboard', { resource_id: id, dagboard_json: edited });
    const line = panel.getByTestId('mcp-call').filter({ hasText: 'Save a dagboard' }).last();
    await expect(line).toHaveAttribute('data-step', 'confirm');
    // In sight as it is, since a click would scroll it there
    await expect(line.getByRole('button', { name: 'Save it' })).toBeInViewport({ ratio: 1 });
    await line.getByRole('button', { name: 'Save it' }).click();
    ranInTab(await saving);
    await expect(page.getByText(EDITED, { exact: true })).toBeVisible();
    await expect(page.getByText(TITLE, { exact: true })).toHaveCount(0);
    await expect(robot).toHaveAttribute('aria-pressed', 'false');

    // Disconnect turns the setting off, and the server answers as with no tab
    await panel.getByRole('button', { name: 'Disconnect' }).click();
    await expect(panel).toHaveCount(0);
    await expect.poll(async () => (await server.call('list_dagboards')).structuredContent?.ranInTab ?? false).toBe(false);
  } finally {
    server.stop();
    rmSync(folder, { recursive: true, force: true });
  }
});
