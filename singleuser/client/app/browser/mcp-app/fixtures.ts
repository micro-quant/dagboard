// What the checks of the app in an AI client's frame (../mcp-app.ts) hand the frame: a sample's
// dagboard, the notebook, data file and workbook an import picks, and the bricks and Viz Brick the
// model writes.
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

export const APP = resolve(fileURLToPath(new URL('../..', import.meta.url)));
// A sample's dagboard, with the app's ids for the library bricks its file names by relative
// reference. Vite's module runner loads it, since Node can't import the contracts' TypeScript.
const DAGBOARDS = createRequire(import.meta.url).resolve('@microquant/samples/dagboards');
const { module: dagboards } = await runnerImport<typeof import('@microquant/samples/dagboards')>(DAGBOARDS, { root: dirname(DAGBOARDS), logLevel: 'error' });
export const SAMPLE: unknown = dagboards.readDagboard({ id: 'Prices and indicators' });
// The dagboard the model saves, by the name people see, as the operations take and give it
export const SAVED = 'Prices';
// bridge-core's sample notebook and its data file, and its sample workbook
export const NOTEBOOKS = join(APP, '..', '..', '..', 'common', 'workers', 'py', 'tests', 'analysis', 'notebooks');
export const WORKBOOK = join(APP, '..', '..', '..', 'common', 'workers', 'py', 'tests', 'analysis', 'workbooks', 'sales.xlsx');
// A brick that reads the workbook's Orders table where analyze_sheet puts it
export const REVENUE = 'import pandas as pd\n\n\ndef handle():\n    orders = pd.read_csv("data/sales/Orders.csv")\n    return orders["Units"] * orders["Price"]\n';
// A Viz Brick that create_widget makes, as its arguments give it
// The hosted endpoint's account: a dagboard of one of the user's own bricks, as the endpoint
// opens it from the account, and the brick
export const ACCOUNT_BRICK = { name: 'account_answer', code: 'def handle() -> float:\n    """The answer."""\n    return 42.0\n' };
export const ACCOUNT_DAGBOARD = JSON.stringify({ dag: { nodes: { '1': { function: { functionId: ACCOUNT_BRICK.name } } } } });
export const BARS = {
  kind: 'visualization', type: 'Sales Bars', description: 'Bars.', inputs: [{ name: '', label: null, type: 'float', container: 'series', default_json: null }],
  outputs: [], settings: [], layout: { w: 8, h: 5 }, script: 'connect(({ inputs }) => { document.body.textContent = String(inputs[""]); });\n', stylesheet: null,
};
