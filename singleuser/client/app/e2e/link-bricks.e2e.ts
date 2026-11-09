// Link Bricks with the assistant, on the release, with the fake vendor's scripted answers: the
// model tries two hosts with probe_url in the browser's runtime, one that lets any site read it (CORS)
// and one that lets only its own, then saves the Link Brick of the instructions' worked example,
// pointed at the first, and runs it. Both hosts are fake APIs that the test routes (FAKE_APIS), so the probe and the brick
// reach them as the browser reaches any host, under CORS.
import { instructionSections } from '@microquant/contracts/ai';
import type { Page, Route } from '@playwright/test';
import { fakeVendor, type Block } from './conversion.ts';
import { expect, FAKE_APIS, test } from './fixtures.ts';
import { setUpKeyFromPanel } from './helpers.ts';

// The model names runtimes and bricks as people see them
const RUNTIME = 'microquant/pyodide';
const [OPEN, CLOSED] = FAKE_APIS;
const RATES = { amount: 1, base: 'EUR', date: '2026-10-20', rates: { GBP: 0.86, JPY: 162.5, USD: 1.1 } };
const DONE = 'The ECB rates brick is saved and runs.';

// The instructions' Frankfurter brick, on the fake host
const example = instructionSections.find(({ id }) => id === 'link-bricks')!.markdown.join('\n');
const FRANKFURTER = /```python\n([\s\S]*?)```/.exec(example)![1]!.replace('https://api.frankfurter.dev/v1', `${OPEN}/v1`);

const toolUse = (id: string, name: string, input: unknown): Block => ({ type: 'tool_use', id, name, input });
const SCRIPT: Block[][] = [
  [
    toolUse('probe_open', 'probe_url', { url: `${OPEN}/v1/latest?base=EUR`, runtime: RUNTIME }),
    toolUse('probe_closed', 'probe_url', { url: `${CLOSED}/v1/latest`, runtime: RUNTIME }),
  ],
  [toolUse('create', 'create_function', { name: 'ecb_rates', code: FRANKFURTER, runtime: RUNTIME })],
  [toolUse('call', 'call_function', { function_id: 'ecb_rates', inputs_json: JSON.stringify({ items: [{ name: 'base', value: { scalar: { string: 'EUR' } } }] }) })],
  [{ type: 'text', text: DONE }],
];

// The fake APIs: the open one lets any site read it, and answers its preflight if the runtime sends
// one; the closed one only its own site, so the browser keeps its answer from the app. The closed one
// names its site because Playwright adds CORS headers to a fulfilled answer that has none
// (microsoft/playwright#12929).
async function fakeApis(page: Page): Promise<string[]> {
  const asked: string[] = [];
  await page.context().route(`${OPEN}/**`, async (route: Route) => {
    asked.push(route.request().url());
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    await (route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: cors })
      : route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(RATES) }));
  });
  await page.context().route(`${CLOSED}/**`, async (route: Route) => {
    asked.push(route.request().url());
    await route.fulfill({ status: 200, headers: { 'access-control-allow-origin': CLOSED }, contentType: 'application/json', body: JSON.stringify(RATES) });
  });
  return asked;
}

// The tool results the vendor got in the request after the one that asked for them, by call id
function results(bodies: string[]): Map<string, { content: string; is_error: boolean }> {
  const found = new Map<string, { content: string; is_error: boolean }>();
  for (const body of bodies) {
    const { messages } = JSON.parse(body) as { messages: { role: string; content: string | { type: string; tool_use_id?: string; content?: string; is_error?: boolean }[] }[] };
    for (const message of messages) {
      for (const part of typeof message.content === 'string' ? [] : message.content) {
        if (part.type === 'tool_result') {
          found.set(part.tool_use_id!, { content: part.content!, is_error: !!part.is_error });
        }
      }
    }
  }
  return found;
}

test('the assistant probes a host that any site may read and one that only its own may, from the browser, then saves and runs a Link Brick on the first', async ({ page, browserName }) => {
  // The vendor's and the bricks' calls come from workers, which Playwright's WebKit doesn't route
  test.skip(browserName === 'webkit', "WebKit's assistant would call the real vendor");
  const { bodies } = await fakeVendor(page, SCRIPT);
  const asked = await fakeApis(page);
  await setUpKeyFromPanel(page);
  const question = page.getByRole('textbox', { name: 'Ask the assistant' });
  await question.fill("Make a brick of the ECB's exchange rates");
  await question.press('Enter');
  await expect(page.getByTestId('assistant-answer').getByText(DONE)).toBeVisible();

  const answers = results(bodies);
  // The open host: read from the browser, its body as the API sent it
  const open = JSON.parse(answers.get('probe_open')!.content) as Record<string, unknown>;
  expect(open).toMatchObject({ url: `${OPEN}/v1/latest?base=EUR`, checkedIn: 'browser', reached: true, status: 200, error: null, truncated: false });
  expect(open.cors).toMatchObject({ browserCanRead: true });
  expect(JSON.parse(open.body as string)).toEqual(RATES);
  // The closed one: the browser kept the response from the page, so a brick on it can't run here
  const closed = JSON.parse(answers.get('probe_closed')!.content) as Record<string, unknown>;
  expect(closed).toMatchObject({ checkedIn: 'browser', reached: false, status: null, cors: { allowOrigin: null, browserCanRead: false } });
  expect(closed.error).toMatch(/can't run in the browser/);
  expect(answers.get('probe_closed')!.is_error).toBe(false);

  // The Link Brick saved, and its run gave a rate per currency
  expect(answers.get('create')).toEqual({ content: JSON.stringify({ status: 'created', function_id: 'ecb_rates' }), is_error: false });
  const called = answers.get('call')!;
  expect(called.is_error).toBe(false);
  expect(called.content).not.toContain('"error"');
  expect(called.content).toContain('USD');
  expect(called.content).toContain('1.1');
  // The probe and the brick asked the open host, and the probe the closed one
  expect(asked.filter((url) => url.startsWith(OPEN)).length).toBeGreaterThanOrEqual(2);
  expect(asked.some((url) => url.startsWith(CLOSED))).toBe(true);
});
