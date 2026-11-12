// Runs the app under its CSP in Chromium, outside npm test and CI:
//   npm run browser:csp --workspace @microquant/app [-- --out results.json] [--shots <dir>]
// It needs the Pyodide host's assets (npm run build:assets --workspace @microquant/pyodide-host),
// Playwright's Chromium and openssl. It builds the app with check.html (browser/pyodide.ts) into a
// temporary folder, and serves it with the app's headers (vite/headers.ts), with the browser
// reporting the CSP's violations to the server (serve.ts). Its bricks use the default sources'
// libraries, whose repos a new workspace reads from GitHub, a host the CSP names, which the fake
// GitHub's copy of them answers (default-repos.ts). Then:
// - check.html saves a brick for each kind of value the widgets draw, and a dagboard with every
//   widget, each visualization fed by a brick or a fixture;
// - the app opens the dagboard, which runs the bricks, and it waits for each widget to draw;
// - the app opens a brick in the brick editor, and a new widget's CSS editor in edit mode;
// - the page calls another host, which the CSP blocks and the server hears of.
// It prints each widget's state and every violation as JSON, with screenshots in <shots>, and
// fails if there's a violation, a widget that didn't draw, or a page that isn't cross-origin
// isolated or calls another host.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, type Browser, type Page } from 'playwright';
import { build, mergeConfig } from 'vite';
import { appConfig } from '../vite.config.ts';
import { PYODIDE_ASSETS } from '../vite/pyodide-assets.ts';
import type { Answer } from './check.ts';
import { INPUTS, RECORD, SELECTIONS, VISUALIZATIONS, type DataType } from './csp-widgets.ts';
import { serveDefaultRepos } from './default-repos.ts';
import type { ServedHosts } from './fake-hosts.ts';
import { serveApp, type Server, type Violation } from './serve.ts';

const APP = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PYODIDE = { org: '_root', bucket: 'lib', name: 'pyodide' };
const DAGBOARD = 'every-widget';

const { values: args } = parseArgs({ options: { out: { type: 'string' }, shots: { type: 'string' } } });
if (!readdirSync(PYODIDE_ASSETS, { withFileTypes: true }).some((entry) => entry.name === 'pyodide-lock.json')) {
  throw new Error(`${PYODIDE_ASSETS} has no Pyodide assets: run npm run build:assets --workspace @microquant/pyodide-host`);
}

// The bricks, by name: each returns one kind of value, with no inputs
const TIMESERIES = `import numpy as np
import pandas as pd


def series(fields: list[str]) -> pd.Series:
    timestamps = pd.date_range("2025-01-01", periods=60, freq="D")
    rng = np.random.default_rng(1)
    ids = [f"{symbol}.{field}" for symbol in ("AAA", "BBB") for field in fields]
    values = 100 + rng.standard_normal((len(timestamps), len(ids))).cumsum(axis=0)
    index = pd.MultiIndex.from_product([timestamps, ids], names=["timestamp", "id"])
    return pd.Series(values.ravel(), index=index)
`;
const BRICKS: Record<string, string> = {
  csp_hloc: `${TIMESERIES}

def handle() -> pd.Series:
    return series(["open", "high", "low", "close"])
`,
  csp_fan: `${TIMESERIES}

def handle() -> pd.Series:
    return series(["main", "up", "down"])
`,
  csp_close: `${TIMESERIES}

def handle() -> pd.Series:
    close = series(["close"])
    return close[close.index.get_level_values("id") == "AAA.close"]
`,
  csp_table: `import pandas as pd


def handle() -> pd.DataFrame:
    return pd.DataFrame(
        {"price": [101.5, 98.2, 120.0, 87.3], "volume": [1200, 3400, 560, 7800], "change": [0.012, -0.034, 0.051, -0.008]},
        index=pd.Index(["AAA", "BBB", "CCC", "DDD"], name="symbol"),
    )
`,
  csp_record: `import pandas as pd


def handle() -> pd.DataFrame:
    return pd.DataFrame(
        {"price": [101.5], "volume": [1200], "listed": [True], "since": [pd.Timestamp("2020-01-02")]},
        index=pd.Index(["AAA"], name="symbol"),
    )
`,
  csp_hierarchy: `import pandas as pd


def handle() -> pd.DataFrame:
    index = pd.MultiIndex.from_product([["Tech", "Energy"], ["Large", "Small"], ["AAA", "BBB"]], names=["sector", "size", "company"])
    return pd.DataFrame({"value": [30.0, 20.0, 25.0, 15.0, 10.0, 5.0, 12.0, 8.0], "color_value": [0.1, -0.2, 0.3, -0.1, 0.05, 0.2, -0.3, 0.15]}, index=index)
`,
  csp_arcs: `import pandas as pd


def handle() -> pd.DataFrame:
    return pd.DataFrame({"start": ["AAA", "AAA", "BBB", "CCC"], "end": ["BBB", "CCC", "DDD", "DDD"], "weight": [0.8, 0.5, 0.3, 0.6]})
`,
  csp_nodes: `import pandas as pd


def handle() -> pd.DataFrame:
    names = ["AAA", "BBB", "CCC", "DDD"]
    return pd.DataFrame([[1.0 if i == j else 0.5 for j in names] for i in names], index=names, columns=names)
`,
  csp_values: `def handle() -> list[float]:
    return [((i * 37) % 101) / 10 for i in range(200)]
`,
  csp_float: 'def handle() -> float:\n    return 0.42\n',
  csp_int: 'def handle() -> int:\n    return 1234\n',
  csp_text: 'def handle() -> str:\n    return "Text from a brick"\n',
  csp_date: 'import datetime\n\n\ndef handle() -> datetime.date:\n    return datetime.date(2025, 1, 2)\n',
  csp_datetime: 'import datetime\n\n\ndef handle() -> datetime.datetime:\n    return datetime.datetime(2025, 1, 2, 3, 4, 5)\n',
  // A 1×1 PNG
  csp_image: `import base64

from brickutils.cast.bytes_to_any import bytes_to_any


def handle() -> bytes:
    return bytes_to_any("image/png", base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="))
`,
};

// The library bricks it uses besides, with their inputs' fixtures
const LIBRARY: Record<string, { functionId: string; fixtures?: Record<string, unknown> }> = {
  surface: { functionId: '_root.lib/examples/graph.vol_surface.sinc', fixtures: { length: { scalar: { int: '20' } } } },
  ols: { functionId: '_root.lib/examples/stats.ols' },
  distribution: { functionId: '_root.lib/examples/performance.distribution' },
};

/** A brick's slots, as GetFunction gives them in the gateway's JSON. */
interface Metadata {
  inputs?: { name: string; spec: Record<string, unknown> }[];
  outputs?: { name: string; dataType: DataType }[];
}

/** The functions' ids, by name: the bricks it saves, and the library's. */
const FUNCTIONS: Record<string, { functionId: string; fixtures?: Record<string, unknown> }> = {
  ...Object.fromEntries(Object.keys(BRICKS).map((name) => [name, { functionId: `_private/${name}` }])),
  ...LIBRARY,
};

/** The dagboard: a node for each brick, with its slots from `metadata`, and every widget, the visualizations two to a row. */
function dagboard(metadata: Record<string, Metadata>) {
  const nodes: Record<string, unknown> = {};
  const arcs: unknown[] = [];
  const ids = new Map<string, number>();
  let next = 1;
  for (const [name, { functionId, fixtures = {} }] of Object.entries(FUNCTIONS)) {
    const { inputs = [], outputs = [] } = metadata[name]!;
    ids.set(name, next);
    nodes[next++] = {
      function: {
        functionId,
        inputs: inputs.map(({ name: input, spec }) => ({ name: input, spec: input in fixtures ? { ...spec, fixture: fixtures[input] } : spec })),
        outputs: outputs.map(({ name: output, dataType }) => ({ name: output, spec: { dataType } })),
      },
    };
  }
  arcs.push(
    { source: { nodeId: ids.get('csp_close'), slotKey: '' }, target: { nodeId: ids.get('ols'), slotKey: 'dependent' } },
    { source: { nodeId: ids.get('csp_close'), slotKey: '' }, target: { nodeId: ids.get('ols'), slotKey: 'regressors' } },
    { source: { nodeId: ids.get('csp_close'), slotKey: '' }, target: { nodeId: ids.get('distribution'), slotKey: 'returns' } },
  );

  const visualizationWidgets = VISUALIZATIONS.map(({ subType, inputs }, i) => {
    const id = next++;
    nodes[id] = {
      widget: {
        inputs: Object.entries(inputs).map(([name, input]) => ({ name, spec: { dataType: input.type, ...('fixture' in input ? { fixture: input.fixture } : {}) } })),
        outputs: [],
      },
    };
    for (const [name, input] of Object.entries(inputs)) {
      if ('from' in input) {
        arcs.push({ source: { nodeId: ids.get(input.from), slotKey: input.slot ?? '' }, target: { nodeId: id, slotKey: name } });
      }
    }
    // Keys 1 to 6 have 1, 6, 8, 12, 16 and 16 columns
    const layoutByLayoutmode = Object.fromEntries(
      [1, 6, 8, 12, 16, 16].map((columns, mode) => {
        const width = columns === 1 ? 1 : columns / 2;
        const [row, column] = columns === 1 ? [i * 4, 0] : [Math.floor(i / 2) * 4, (i % 2) * width];
        return [String(mode + 1), { row, column, width, height: 4, minimumWidth: 0, minimumHeight: 0 }];
      }),
    );
    return { widget: { id, label: subType, widgetSubtype: subType, jsonSettings: {} }, layoutByLayoutmode };
  });

  const inputWidgets = INPUTS.map(({ subType, selections, record }) => {
    const id = next++;
    nodes[id] = {
      widget: {
        inputs: selections
          ? [{ name: 'Selections', spec: { dataType: { series: { values: 'STRING', container: 'LIST', index: [] } }, fixture: SELECTIONS } }]
          : record
            ? [{ name: 'Record', spec: { dataType: RECORD.type } }]
            : [],
        outputs: [],
      },
    };
    if (record) {
      arcs.push({ source: { nodeId: ids.get(RECORD.from), slotKey: '' }, target: { nodeId: id, slotKey: 'Record' } });
    }
    return { widget: { id, label: subType, widgetSubtype: subType, jsonSettings: {} } };
  });

  return {
    dag: { nodes, arcs, outputSlotAliases: {} },
    inputPanel: { inputWidgets },
    tabs: [{ name: 'Every widget', inputPanel: { inputWidgets: [] }, outputPanels: [{ title: 'Visualizations', collapsible: false, inputPanel: { inputWidgets: [] }, visualizationWidgets }] }],
    defaultValues: {},
    settings: { refreshOnInputChange: true },
  };
}

const call = async (page: Page, method: string, body: unknown): Promise<unknown> => {
  const answer: Answer = await page.evaluate(([m, b]) => window.monoserver.call(m, b), [method, body] as const);
  if (!answer.ok) {
    throw new Error(`${method} failed: ${JSON.stringify(answer)}`);
  }
  return answer.response;
};

/** Saves the bricks and the dagboard through check.html. */
async function save(page: Page, server: Server) {
  await page.goto(`${server.url}browser/check.html`);
  await page.waitForFunction(() => window.monoserver !== undefined);
  for (const [name, code] of Object.entries(BRICKS)) {
    await call(page, 'mq.faasd.FunctionService/SaveTmpFunction', { functionCode: { functionId: `_private/${name}`, code, runtimeEnvId: PYODIDE } });
  }
  const metadata: Record<string, Metadata> = {};
  for (const [name, { functionId }] of Object.entries(FUNCTIONS)) {
    metadata[name] = ((await call(page, 'mq.faasd.FunctionService/GetFunction', { functionId })) as { metadata: Metadata }).metadata;
  }
  await call(page, 'mq.object_store.SimpleObjectStore/PutObject', {
    bucket: { org: '_root', name: '_private', objectType: 'mq.dagboard.Dagboard' },
    objectId: DAGBOARD,
    object: { '@type': 'mq.dagboard.Dagboard', ...dagboard(metadata) },
    searchMetadata: { singleValue: { description: 'Every widget, under the CSP' } },
  });
}

interface WidgetState {
  subType: string;
  /** Whether it drew a chart, a table, an image or its value, and no error. */
  drew: boolean;
  /** Its text, which names its error when it has one. */
  text: string;
}

/** Opens the dagboard, which runs its bricks, and waits until no widget is loading. */
async function openDagboard(page: Page, server: Server): Promise<WidgetState[]> {
  await page.goto(`${server.url}dagboards/${DAGBOARD}`);
  const cards = page.locator('[data-tour^="viz-widget-"]');
  await cards.first().waitFor({ timeout: 60_000 });
  // The bricks run in a Pyodide host, which starts first
  await page.waitForFunction(
    () => [...document.querySelectorAll('[data-tour^="viz-widget-"]')].every((card) => card.querySelector('.mantine-LoadingOverlay-root') === null),
    undefined,
    { timeout: 180_000, polling: 1_000 },
  );
  // Then each widget's chunk loads and draws
  await page.waitForTimeout(5_000);
  return cards.evaluateAll((elements) =>
    elements.map((card) => {
      const text = (card as HTMLElement).innerText.replace(/\s+/g, ' ').trim();
      const subType = /^viz-widget-(.*)-\d+$/.exec(card.getAttribute('data-tour') ?? '')?.[1] ?? '';
      const drawn = card.querySelector('canvas, table, .ag-root, img[src^="data:"], .js-plotly-plot, .tiptap, .ProseMirror, h1');
      return { subType, drew: (drawn !== null || text.length > subType.length) && !text.includes('Error'), text: text.slice(0, 200) };
    }),
  );
}

/** Opens the brick editor on one of the bricks, and gives the lines Monaco drew. */
async function openBrickEditor(page: Page, server: Server): Promise<number> {
  await page.goto(`${server.url}bricks/csp_hloc`);
  await page.locator('.monaco-editor .view-line').first().waitFor({ timeout: 60_000 });
  return page.locator('.monaco-editor .view-line').count();
}

/** Adds a Markdown widget to a new dagboard, opens its CSS tab, and gives whether Monaco's CSS worker marked an error. */
async function openCssEditor(page: Page, server: Server): Promise<boolean> {
  await page.goto(`${server.url}dagboards/_new`);
  await page.locator('[data-tour="dagboard-add-floating"]').click();
  await page.locator('[data-tour="dagboard-add-viz"]').click();
  await page.locator('[data-tour="input-widget-card-markdown"]').click();
  await page.locator('[data-tour="node-editor"]').waitFor();
  await page.getByRole('tab', { name: 'CSS' }).click();
  const editor = page.locator('[data-tour="node-editor"] .monaco-editor').first();
  await editor.waitFor({ timeout: 60_000 });
  await editor.click();
  await page.keyboard.type('.title { colr: red; }');
  return page
    .locator('[data-tour="node-editor"] .squiggly-warning, [data-tour="node-editor"] .squiggly-error')
    .first()
    .waitFor({ timeout: 30_000 })
    .then(() => true, () => false);
}

const out = mkdtempSync(join(tmpdir(), 'app-csp-'));
const violations: Violation[] = [];
let server: Server | undefined;
let repos: ServedHosts | undefined;
let browser: Browser | undefined;
try {
  console.error(`Building the app with browser/check.html into ${out}`);
  await build({
    ...mergeConfig(appConfig(), {
      root: APP,
      logLevel: 'error',
      build: { outDir: out, emptyOutDir: true, rolldownOptions: { input: { index: join(APP, 'index.html'), check: join(APP, 'browser', 'check.html') } } },
    }),
    configFile: false,
  });
  server = await serveApp(out, { violations });
  repos = await serveDefaultRepos();
  browser = await chromium.launch({ headless: true });
  console.error(`Running the app in Chromium ${browser.version()}`);
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ...repos.options });
  const errors: string[] = [];
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  const shot = async (name: string) => {
    if (args.shots) {
      mkdirSync(args.shots, { recursive: true });
      await page.screenshot({ path: join(args.shots, `${name}.png`), fullPage: true });
    }
  };

  await save(page, server);
  const widgets = await openDagboard(page, server);
  const isolated = await page.evaluate(() => crossOriginIsolated);
  // The dagboard scrolls inside the page, so the viewport grows to show every widget
  const height = await page.evaluate(() => {
    let scroller = document.querySelector('[data-tour^="viz-widget-"]')?.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
      scroller = scroller.parentElement;
    }
    return window.innerHeight + (scroller ? scroller.scrollHeight - scroller.clientHeight : 0);
  });
  await page.setViewportSize({ width: 1600, height });
  await page.waitForTimeout(2_000);
  await shot('1-every-widget');
  await page.setViewportSize({ width: 1600, height: 1000 });
  const brickEditorLines = await openBrickEditor(page, server);
  await shot('2-brick-editor');
  const cssDiagnostics = await openCssEditor(page, server);
  await shot('3-css-editor');
  // The last reports reach the server
  await page.waitForTimeout(2_000);
  const found = violations.splice(0);

  // And the policy holds: the page may not call another host, and the server hears of it
  const probe = await page.evaluate(() => fetch('https://example.com/').then(() => 'fetched', () => 'blocked'));
  await page.waitForTimeout(2_000);
  const enforced = probe === 'blocked' && violations.some((violation) => String(violation['blocked-uri']).startsWith('https://example.com'));
  await context.close();

  const result = {
    browser: `chromium ${browser.version()}`,
    crossOriginIsolated: isolated,
    enforced,
    widgets,
    brickEditorLines,
    cssDiagnostics,
    violations: found.map((violation) => ({
      document: violation['document-uri'],
      directive: violation['effective-directive'] ?? violation['violated-directive'],
      blocked: violation['blocked-uri'],
      source: violation['source-file'] === undefined ? undefined : `${String(violation['source-file'])}:${String(violation['line-number'])}:${String(violation['column-number'])}`,
      sample: violation['script-sample'] || undefined,
    })),
    errors,
  };
  console.log(JSON.stringify(result, null, 1));
  if (args.out) {
    writeFileSync(args.out, `${JSON.stringify(result, null, 1)}\n`);
  }
  const drew = widgets.length === VISUALIZATIONS.length && widgets.every((widget) => widget.drew);
  if (!(isolated && enforced && found.length === 0 && drew && brickEditorLines > 0 && cssDiagnostics)) {
    process.exitCode = 1;
  }
} finally {
  await browser?.close();
  await server?.close();
  await repos?.close();
  rmSync(out, { recursive: true, force: true });
}
