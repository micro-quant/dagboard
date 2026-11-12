// The checks of the app in an AI client's frame (../mcp-app.ts), each on a page of the fake client
// (client.ts): what the app does for each tool call, and, in a client whose policy refuses what
// bricks need, the link it gives instead.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_OPERATIONS } from '@microquant/contracts/mcp-app';
import type { Browser, Page } from 'playwright';
import { ACCOUNT_BRICK, ACCOUNT_DAGBOARD, BARS, NOTEBOOKS, REVENUE, SAMPLE, SAVED, WORKBOOK } from './fixtures.ts';
import { STEP_MS } from './options.ts';

/** Waits for what `test` says of the call at `index`, naming `step` if it doesn't come. */
async function waitFor(page: Page, step: string, index: number, test: string) {
  try {
    await page.waitForFunction(`(() => { const call = window.calls[${index}]; return call !== undefined && (${test}); })()`, undefined, { timeout: STEP_MS, polling: 250 });
  } catch (error) {
    // What the panel says, and what the client heard
    const panel = await view(page).getByRole('status', { name: "dagboard.ai's calls" }).innerText({ timeout: 5000 }).catch(() => '(no panel)');
    const heard = JSON.stringify(await page.evaluate((at) => window.calls[at], index)).slice(0, 2000);
    const shot = join(tmpdir(), 'mcp-app-failure.png');
    await page.screenshot({ path: shot }).catch(() => undefined);
    const body = (await view(page).locator('body').innerHTML({ timeout: 5000 }).catch(() => '(no body)')).slice(0, 3000);
    console.error(`The page as it failed, in ${shot}. The frame's body: ${body}`);
    for (const frame of page.frames()) {
      const errors = await frame.evaluate(() => (globalThis as { __errors?: string[] }).__errors).catch((e: unknown) => [`(can't read: ${String(e)})`]);
      console.error(`${frame.url()}: ${JSON.stringify(errors)}`);
    }
    throw new Error(`${step}: the frame didn't, in ${STEP_MS / 1000} s (${error instanceof Error ? error.message.split('\n')[0] : String(error)}).\nThe panel: ${panel}\nThe client heard: ${heard}\nThe frames: ${page.frames().map((frame) => frame.url()).join(', ')}`, { cause: error });
  }
}

const record = (page: Page, index: number) => page.evaluate((at) => window.calls[at]!, index);
const text = (blocks: { text: string }[]) => blocks.map((block) => block.text).join('\n');
// The app's frame, inside the sandbox's
const view = (page: Page) => page.frameLocator('#frames iframe').frameLocator('iframe');

function check(condition: unknown, what: string): asserts condition {
  if (!condition) {
    throw new Error(`Failed: ${what}`);
  }
  console.error(`ok: ${what}`);
}

export async function checks(browser: Browser, hostUrl: string) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const refused: string[] = [];
  page.on('console', (message) => {
    const said = message.text();
    if (/Refused to|Content Security Policy/i.test(said)) {
      refused.push(said);
    }
    if (message.type() === 'error' || message.type() === 'warning' || process.env.MCP_APP_VERBOSE) {
      console.error(`[${message.type()}] ${said}`);
    }
  });
  page.on('pageerror', (error) => console.error(`[pageerror] ${error.message}`));
  // Every frame's uncaught errors, which reach no listener of the page's otherwise
  await page.addInitScript(() => {
    const errors: string[] = ((globalThis as { __errors?: string[] }).__errors = []);
    const said = (text: string) => {
      errors.push(text);
      console.error(text);
    };
    addEventListener('error', (event) => said(`uncaught in ${location.href}: ${event.message} ${event.error?.stack ?? ''}`));
    addEventListener('unhandledrejection', (event) => said(`unhandled in ${location.href}: ${event.reason?.stack ?? event.reason}`));
  });
  await page.goto(hostUrl);

  // A sample's dagboard, computed in the user's browser, in the client's dark theme
  await page.evaluate((sample) => window.showCall({ name: 'compute_dag', args: { dagboard_json: JSON.stringify(sample) }, call: 'c1', theme: 'dark', id: 'tool-1' }), SAMPLE);
  await waitFor(page, 'connecting', 0, 'call.initialized');
  let call = await record(page, 0);
  check(call.appInfo?.name === 'dagboard.ai', 'the app says it is dagboard.ai');
  check(JSON.stringify(call.appCapabilities?.availableDisplayModes) === '["inline","fullscreen"]' && call.appCapabilities?.tools !== undefined, 'it offers inline and full screen, and its own tools');
  await waitFor(page, 'computing the sample', 0, 'call.messages.length > 0');
  call = await record(page, 0);
  const computed = text(call.modelContext.at(-1)!.content);
  check(computed.startsWith("dagboard.ai ran compute_dag in the user's browser. Its output:\n"), `the model gets compute_dag's output (${computed.slice(0, 300)})`);
  // The output, or its first MODEL_CONTEXT_LIMIT characters
  const shown = computed.slice(computed.indexOf('\n') + 1);
  const cut = /\n… \((\d+) more characters cut\)$/.exec(shown);
  const nodes = new Set([...shown.matchAll(/\{"id":(\d+),"results":/g)].map(([, id]) => id));
  check(nodes.size >= 2 && !shown.includes('"error":'), `the sample's nodes computed with no error, ${nodes.size} of them in what the model gets${cut ? `, cut with ${cut[1]} more characters` : ''}`);
  check(text(call.messages[0]!.content) === 'dagboard.ai ran “Compute a dagboard”.' && call.messages[0]!.role === 'user', 'a message starts the model’s next turn');
  check(call.sizes.some(({ height }) => height === 640), 'it tells the client its height');
  const frames = page.frames().map((frame) => frame.url());
  check(frames.some((url) => url.startsWith('blob:')), "the Pyodide hosts' frame is a blob: document");
  const sandboxed = await view(page).locator('iframe[sandbox="allow-scripts"]').count();
  check(sandboxed >= 1, 'the sandbox attribute puts it in an opaque origin');
  const scheme = await view(page).locator('html').getAttribute('data-mantine-color-scheme');
  check(scheme === 'dark', "the app takes the client's theme");
  check(await view(page).getByRole('button', { name: 'Open AI assistant' }).count() === 0, "the app's own assistant isn't there");

  // A write waits for the user, and runs once they confirm it
  await page.evaluate((sample) => window.showCall({ name: 'save_dagboard', args: { resource_id: 'Prices', dagboard_json: JSON.stringify(sample) }, call: 'c2' }), SAMPLE);
  await view(page).getByRole('button', { name: 'Save it' }).waitFor({ timeout: STEP_MS });
  call = await record(page, 1);
  check(call.modelContext.length === 0, 'nothing runs before the user confirms');
  await view(page).getByRole('button', { name: 'Save it' }).click();
  await waitFor(page, 'saving', 1, 'call.messages.length > 0');
  call = await record(page, 1);
  check(text(call.modelContext.at(-1)!.content).includes(`"resource_id":"${SAVED}"`), 'the model gets the saved id');

  // The frame opened the saved dagboard, which computes; a change saved in the frame keeps its picture
  await view(page).locator('#finished-computing').waitFor({ state: 'attached', timeout: STEP_MS });
  await view(page).locator('[data-tour="dagboard-toolbar-edit"]').click();
  await view(page).locator('[data-tour="tab-new-tab"]').click();
  await view(page).locator('[data-tour="save-dashboard-button"]').click();
  const saveForm = view(page).locator('[data-tour="save-dashboard-form-save-button"]');
  await saveForm.click();
  await saveForm.waitFor({ state: 'detached', timeout: STEP_MS });
  await view(page).locator('[data-tour="dagboard-toolbar-home"]').click();
  const picture = view(page).locator('.dashboard-card', { hasText: 'Prices' }).locator('[data-picture="chart"]');
  await picture.waitFor({ timeout: STEP_MS });
  check(await picture.count() === 1, "a save in the frame after a compute keeps the dagboard's picture, which its card on the home shows");
  const tint = await view(page).locator('html').evaluate((html) => getComputedStyle(html).getPropertyValue('--app-tint').trim());
  check(tint !== '', `the frame has the theme's colours (--app-tint is ${tint || 'unset'})`);

  // A later frame has it, through its own tools too
  await page.evaluate(() => window.showCall({ name: 'list_dagboards', args: {}, call: 'c3' }));
  await waitFor(page, 'listing', 2, 'call.messages.length > 0');
  call = await record(page, 2);
  check(text(call.modelContext.at(-1)!.content).includes(`"${SAVED}"`), 'a later frame lists the saved dagboard');
  await page.evaluate(() => window.callAppTool('list_dagboards', {}));
  call = await record(page, 2);
  const [tools] = call.appTools;
  check(tools?.listed.result?.tools.length === APP_OPERATIONS.length, `tools/list gives the ${APP_OPERATIONS.length} operations`);
  check(tools?.called.result?.isError === false && text(tools.called.result.content).includes(`"${SAVED}"`), "tools/call answers the operation's output");

  // The sidebar's Samples, the site's gallery, opens on the app's host through the client, and the frame keeps the app
  await view(page).getByRole('link', { name: 'Samples' }).first().click({ timeout: STEP_MS });
  await waitFor(page, 'opening the gallery', 2, 'call.opened.length > 0');
  call = await record(page, 2);
  check(/^http:\/\/app\.localhost:\d+\/samples\/$/.test(call.opened[0] ?? ''), `the gallery opens on the app's host (${call.opened.join(', ')})`);
  check(await view(page).getByRole('link', { name: 'Samples' }).count() > 0, 'and the frame keeps the app');

  // A declined write runs nothing
  await page.evaluate(() => window.showCall({ name: 'create_function', args: { name: 'nope', code: 'def handle() -> int:\n    return 1\n', runtime: 'microquant/pyodide' }, call: 'c4' }));
  await view(page).getByRole('button', { name: "Don't" }).click({ timeout: STEP_MS });
  await waitFor(page, 'declining', 3, 'call.messages.length > 0');
  call = await record(page, 3);
  check(text(call.modelContext.at(-1)!.content) === "The user declined create_function, so dagboard.ai didn't run it.", 'the model hears the user declined');
  check(text(call.messages[0]!.content) === 'I declined “Create a brick”.', 'and a message says so');

  // The first call, shown again, doesn't run again
  await page.evaluate((sample) => window.showCall({ name: 'compute_dag', args: { dagboard_json: JSON.stringify(sample) }, call: 'c1', id: 'tool-1' }), SAMPLE);
  await view(page).getByText('It ran earlier in this conversation.').waitFor({ timeout: STEP_MS });
  await page.waitForTimeout(2000);
  call = await record(page, 4);
  check(call.modelContext.length === 0 && call.messages.length === 0, 'a call shown again runs nothing and says nothing');

  // An import: the user picks a notebook and its data file, which a later frame reads
  await page.evaluate(() => window.showCall({ name: 'start_import', args: { files: null }, call: 'c5' }));
  await view(page).getByRole('button', { name: 'Start' }).waitFor({ timeout: STEP_MS });
  await view(page).locator('input[type="file"]').nth(0).setInputFiles(join(NOTEBOOKS, 'sales_report.ipynb'));
  await view(page).locator('input[type="file"]').nth(1).setInputFiles(join(NOTEBOOKS, 'sales.csv'));
  await view(page).getByRole('button', { name: 'Start' }).click();
  await waitFor(page, 'starting the import', 5, 'call.messages.length > 0');
  call = await record(page, 5);
  const started = text(call.modelContext.at(-1)!.content);
  check(started.includes('"specialist":"notebook"') && started.includes('# Importing code in an AI client'), 'start_import gives the model the files and the instructions');
  check(started.includes('"path":"sales_report/sales.csv"'), "and the data file's path in the workspace");
  const startedLine = view(page).getByText('Importing sales_report.ipynb, with 1 data file in data/sales_report/.');
  await startedLine.waitFor({ timeout: STEP_MS });
  check(await startedLine.isVisible(), 'the panel says what it started');
  await page.evaluate(() => window.showCall({ name: 'analyze_code', args: { file: 'sales_report.ipynb' }, call: 'c6' }));
  await waitFor(page, 'analysing the notebook', 6, 'call.messages.length > 0');
  call = await record(page, 6);
  const analysed = text(call.modelContext.at(-1)!.content);
  check(analysed.startsWith("dagboard.ai ran analyze_code in the user's browser. Its output:\n{\"schemaVersion\""), `a later frame analyses the notebook kept, in Pyodide (${analysed.slice(0, 200)})`);

  // Or the model passes a module's text, which the app takes without asking, in place of the notebook
  await page.evaluate(() => window.showCall({ name: 'start_import', args: { files: [{ name: 'double.py', text: 'def double(x: float) -> float:\n    return 2 * x\n' }] }, call: 'c7' }));
  await waitFor(page, "starting an import of the model's text", 7, 'call.messages.length > 0');
  call = await record(page, 7);
  check(text(call.modelContext.at(-1)!.content).includes('"specialist":"python"'), 'start_import takes a module the model passes, without asking');
  await page.evaluate(() => window.showCall({ name: 'analyze_code', args: { file: 'double.py' }, call: 'c8' }));
  await waitFor(page, 'analysing the module', 8, 'call.messages.length > 0');
  call = await record(page, 8);
  const module = text(call.modelContext.at(-1)!.content);
  check(module.includes('"schemaVersion"') && module.includes('"name":"double.py"'), `a later frame analyses the module, in Pyodide (${module.slice(0, 200)})`);

  // import_bundle checks the saved dagboard without asking, opens it, and shows the report
  await page.evaluate((id) => window.showCall({ name: 'import_bundle', args: { resource_id: id, summary: 'Prices and indicators.', map: [], checks: [], missing_packages: [] }, call: 'c9' }), SAVED);
  await waitFor(page, 'handing the import on', 9, 'call.messages.length > 0');
  call = await record(page, 9);
  check(text(call.modelContext.at(-1)!.content).includes('"status":"in_review"'), `import_bundle checks the saved dagboard (${text(call.modelContext.at(-1)!.content).slice(0, 300)})`);
  const reported = view(page).getByText('Prices is imported. It has no outputs to check.');
  await reported.waitFor({ timeout: STEP_MS });
  check(await reported.isVisible(), 'the panel shows its report');

  // A workbook: the user picks it alone, analyze_sheet puts its tables in the workspace, where a
  // brick reads one, and call_function withholds the rows
  await page.evaluate(() => window.showCall({ name: 'start_import', args: { files: null }, call: 'c10' }));
  await view(page).getByRole('button', { name: 'Start' }).waitFor({ timeout: STEP_MS });
  await view(page).locator('input[type="file"]').nth(0).setInputFiles(WORKBOOK);
  check(await view(page).getByText('None: a workbook holds its data').isVisible(), 'a workbook takes no data files');
  await view(page).getByRole('button', { name: 'Start' }).click();
  await waitFor(page, "starting the workbook's import", 10, 'call.messages.length > 0');
  call = await record(page, 10);
  check(text(call.modelContext.at(-1)!.content).includes('"specialist":"spreadsheet"'), 'start_import takes the workbook');
  await page.evaluate(() => window.showCall({ name: 'analyze_sheet', args: { file: 'sales.xlsx' }, call: 'c11' }));
  await waitFor(page, 'analysing the workbook', 11, 'call.messages.length > 0');
  call = await record(page, 11);
  const sheet = text(call.modelContext.at(-1)!.content);
  check(sheet.includes('"dataFile":"sales/Orders.csv"'), `a later frame analyses the workbook, in Pyodide (${sheet.slice(0, 200)})`);
  await page.evaluate((code) => window.showCall({ name: 'create_function', args: { name: 'revenue', code, runtime: 'microquant/pyodide' }, call: 'c12' }), REVENUE);
  await view(page).getByRole('button', { name: 'Create it' }).click({ timeout: STEP_MS });
  await waitFor(page, 'creating the brick', 12, 'call.messages.length > 0');
  await page.evaluate(() => window.showCall({ name: 'call_function', args: { function_id: 'revenue', inputs_json: '{}' }, call: 'c13' }));
  await waitFor(page, 'running the brick', 13, 'call.messages.length > 0');
  call = await record(page, 13);
  const revenue = text(call.modelContext.at(-1)!.content);
  check(/"withheld":\[\{"at":"[^"]+","rows":20,"sum":/.test(revenue), `the brick reads the table in the workspace, and the model gets 10 of its 20 rows (${revenue.slice(0, 400)})`);

  // create_widget makes a Viz Brick once the user confirms it, and a later frame reads it
  await page.evaluate((bars) => window.showCall({ name: 'create_widget', args: bars, call: 'c14' }), BARS);
  await view(page).getByText('Create the Viz Brick Sales Bars in your workspace, in place of any of yours with its type.').waitFor({ timeout: STEP_MS });
  call = await record(page, 14);
  check(call.modelContext.length === 0, 'create_widget waits for the user');
  await view(page).getByRole('button', { name: 'Create it' }).click();
  await waitFor(page, 'creating the Viz Brick', 14, 'call.messages.length > 0');
  call = await record(page, 14);
  const created = text(call.modelContext.at(-1)!.content);
  check(created.includes('"status":"created"') && created.includes('"name":"@workspace/sales-bars"'), `create_widget makes the Viz Brick (${created.slice(0, 300)})`);
  const made = view(page).getByText('Created the Viz Brick Sales Bars (@workspace/sales-bars 1.0.0).');
  await made.waitFor({ timeout: STEP_MS });
  check(await made.isVisible(), 'the panel names the Viz Brick it made');
  await page.evaluate(() => window.showCall({ name: 'get_widget', args: { type: 'Sales Bars' }, call: 'c15' }));
  await waitFor(page, 'reading the Viz Brick', 15, 'call.messages.length > 0');
  call = await record(page, 15);
  const read = text(call.modelContext.at(-1)!.content);
  check(read.includes('"own":true') && read.includes('connect(({ inputs })'), `a later frame's get_widget reads it as the user's own (${read.slice(0, 300)})`);

  // The hosted endpoint's account: a dagboard opened from it loads with its brick, which a later frame runs
  const opened = { resource_id: 'Answers', dagboard_json: ACCOUNT_DAGBOARD, bricks: [ACCOUNT_BRICK] };
  await page.evaluate((given) => window.showCall({ name: 'open_account_dagboard', args: { resource_id: 'Answers' }, call: 'c16', structured: { account: true, opened: given } }), opened);
  await waitFor(page, 'opening a dagboard from the account', 16, 'call.messages.length > 0');
  call = await record(page, 16);
  const openedText = text(call.modelContext.at(-1)!.content);
  check(openedText === `dagboard.ai ran open_account_dagboard in the user's browser. Its output:\n${ACCOUNT_DAGBOARD}`, `the account's dagboard loads into the frame (${openedText.slice(0, 300)})`);
  check(call.serverTools.length === 0, 'opening it writes nothing to the account');
  await page.evaluate((name) => window.showCall({ name: 'call_function', args: { function_id: name, inputs_json: '{}' }, call: 'c17' }), ACCOUNT_BRICK.name);
  await waitFor(page, "running the account's brick", 17, 'call.messages.length > 0');
  call = await record(page, 17);
  const answered = text(call.modelContext.at(-1)!.content);
  check(answered.includes('42') && !answered.includes('"error":'), `a later frame runs the account's brick (${answered.slice(0, 300)})`);

  // A save the user confirms goes to the account too, with the brick
  await page.evaluate((dagboard) => window.showCall({ name: 'save_dagboard', args: { resource_id: 'Answers', dagboard_json: dagboard }, call: 'c18', structured: { account: true } }), ACCOUNT_DAGBOARD);
  await view(page).getByText('Save the dagboard Answers to your dagboard.ai account, in place of any with its name, with the bricks of yours it uses.').waitFor({ timeout: STEP_MS });
  await view(page).getByRole('button', { name: 'Save it' }).click();
  await waitFor(page, 'saving to the account', 18, 'call.messages.length > 0');
  call = await record(page, 18);
  const [save] = call.serverTools;
  check(
    save?.name === 'account_save_dagboard' && JSON.stringify(save.arguments.bricks) === JSON.stringify([ACCOUNT_BRICK]),
    `the save goes to the account, through the client, with the brick (${JSON.stringify(call.serverTools).slice(0, 300)})`,
  );
  check(text(call.modelContext.at(-1)!.content).endsWith('\nDone in the account.'), 'the model gets what the account said');

  // A delete from the account waits for the user, then goes to the account
  await page.evaluate(() => window.showCall({ name: 'delete_account_dagboard', args: { resource_id: 'Answers' }, call: 'c19', structured: { account: true } }));
  await view(page).getByRole('button', { name: 'Delete it' }).waitFor({ timeout: STEP_MS });
  call = await record(page, 19);
  check(call.serverTools.length === 0, 'a delete waits for the user');
  await view(page).getByRole('button', { name: 'Delete it' }).click();
  await waitFor(page, 'deleting from the account', 19, 'call.messages.length > 0');
  call = await record(page, 19);
  check(JSON.stringify(call.serverTools) === JSON.stringify([{ name: 'account_delete_dagboard', arguments: { resource_id: 'Answers' } }]), 'the delete goes to the account once the user confirms it');

  check(refused.length === 0, `nothing broke the frame's policy${refused.length ? `: ${refused.join('; ')}` : ''}`);
  await page.close();
}

/**
 * In a client whose sandbox's policy refuses what bricks need: nothing runs, and the frame gives the
 * link to the app's files at `appUrl`, with `reason`, if given, within `within` ms.
 */
export async function cantRunChecks(browser: Browser, hostUrl: string, appUrl: string, { reason, within }: { reason?: string; within?: number } = {}) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.on('console', (message) => {
    if (message.type() === 'error' || process.env.MCP_APP_VERBOSE) {
      console.error(`[${message.type()}] ${message.text()}`);
    }
  });
  await page.goto(hostUrl);
  const shownAt = Date.now();
  await page.evaluate((id) => window.showCall({ name: 'get_dagboard', args: { resource_id: id }, call: 'r1', id: 'tool-r1' }), SAVED);
  await waitFor(page, "saying it can't run", 0, 'call.messages.length > 0');
  const took = Date.now() - shownAt;
  const call = await record(page, 0);
  const link = `${appUrl}dagboards/${SAVED}`;
  const told = text(call.modelContext.at(-1)!.content);
  check(
    told.startsWith("dagboard.ai can't run get_dagboard in this client's frame, since ") && told.endsWith(`can run it: ${link}`),
    `where the frame can't run bricks, the model gets why, and the link, in ${took} ms (${told})`,
  );
  if (reason !== undefined) {
    check(told.includes(`since ${reason}, so`) && took < within!, `it's that ${reason}, within ${within} ms`);
  }
  check(text(call.messages[0]!.content) === `dagboard.ai can't run “Load a dagboard” here: I'll open ${link} instead.`, 'and a message with the link starts its next turn');
  const open = view(page).getByRole('link', { name: 'Open it in dagboard.ai' });
  check(await open.getAttribute('href') === link, 'the frame shows the link in place of the app');
  await open.click();
  await page.waitForFunction(() => window.calls[0]!.opened.length > 0, undefined, { timeout: STEP_MS });
  check(JSON.stringify((await record(page, 0)).opened) === JSON.stringify([link]), 'which the client opens');
  await page.close();
}
