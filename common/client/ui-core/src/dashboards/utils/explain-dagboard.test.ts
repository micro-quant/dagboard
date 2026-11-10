// "Explain this dagboard": the question is built from the dagboard alone, on a sample
// dagboard with an input, a brick and a chart, wired in a row.
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import { describe, expect, it } from 'vitest';

import {
  DOC_LIMIT,
  explainDagboardPrompt,
  type ExplainedDagboard,
} from './explain-dagboard.ts';

const TICKER = {
  type: 'inpWidget',
  label: 'Ticker',
  subType: 'Text Input',
  inputs: [],
  outputs: [{ name: '', type: 'str', container: 'scalar', value: 'SPY' }],
  settings: [],
  location: { level: 'dashboard' },
} as unknown as NodeType;

const PRICES = {
  type: 'function',
  functionId: 'local.mine/prices',
  inputs: [
    { name: 'ticker', type: 'str', container: 'scalar' },
    { name: 'window', label: 'Window', type: 'int', container: 'scalar' },
  ],
  outputs: [{ name: 'prices', type: 'unknown', container: 'dataframe' }],
  settings: [],
} as unknown as NodeType;

const CHART = {
  type: 'vizWidget',
  label: 'Price chart',
  subType: 'Line Chart',
  inputs: [{ name: '', type: 'unknown', container: 'dataframe' }],
  outputs: [],
  settings: [],
} as unknown as NodeType;

const SAMPLE = {
  dashboard: {
    id: 'prices',
    description: 'Daily prices of a ticker, with a moving average.',
    tabIds: ['t1'],
  },
  tabsById: { t1: { name: 'Overview', outputPanelIds: ['p1'] } },
  outputPanelsById: { p1: { title: 'Prices', vizWidgetIds: [3] } },
  nodesById: { 3: CHART, 1: TICKER, 2: PRICES },
  edges: [
    {
      sourceNodeId: 1,
      sourceVariableName: '',
      targetNodeId: 2,
      targetVariableName: 'ticker',
    },
    {
      sourceNodeId: 2,
      sourceVariableName: 'prices',
      targetNodeId: 3,
      targetVariableName: '',
    },
  ],
} as unknown as ExplainedDagboard;

const DOCS = {
  'local.mine/prices':
    "Loads the daily prices of `ticker`.\n\n  window: the moving average's days.\n",
};

describe('the question that explains a dagboard', () => {
  it('names its title, description, inputs, bricks with their docstrings, results and wires', () => {
    expect(explainDagboardPrompt(SAMPLE, DOCS)).toBe(
      [
        'Explain this dagboard to someone who opens it for the first time: what it does, and how to use its inputs. Keep it short, and name the inputs as the dagboard does.',
        '',
        'Dagboard: prices',
        'Description: Daily prices of a ticker, with a moving average.',
        '',
        'Inputs:',
        '- Input Brick "Ticker" (Text Input), which gives str',
        '',
        'Logic Bricks, which compute:',
        '- Logic Brick local.mine/prices',
        '  Docstring: Loads the daily prices of `ticker`.',
        '',
        "      window: the moving average's days.",
        '  Inputs: ticker (str), Window (int)',
        '  Outputs: prices (dataframe)',
        '',
        'Viz Bricks, which show the results:',
        '- Viz Brick "Price chart" (Line Chart), in tab "Overview", panel "Prices"',
        '',
        'Wires, from an output to an input:',
        '- Input Brick "Ticker" -> Logic Brick local.mine/prices, ticker',
        '- Logic Brick local.mine/prices, prices -> Viz Brick "Price chart"',
      ].join('\n')
    );
  });

  it("holds no input's value", () => {
    expect(explainDagboardPrompt(SAMPLE, DOCS)).not.toContain('SPY');
  });

  it("takes the node's own docstring when the catalogue has none, and clips a long one", () => {
    const long = 'x'.repeat(DOC_LIMIT + 10);
    const withDoc = {
      ...SAMPLE,
      nodesById: { ...SAMPLE.nodesById, 2: { ...PRICES, doc: long } },
    } as ExplainedDagboard;
    expect(explainDagboardPrompt(withDoc)).toContain(
      `  Docstring: ${'x'.repeat(DOC_LIMIT)}...\n`
    );
    expect(explainDagboardPrompt(SAMPLE)).toContain('  Docstring: none\n');
  });

  it('clips a docstring between whole characters, never half of an emoji', () => {
    const doc = `${'x'.repeat(DOC_LIMIT - 1)}📈 rising`;
    const withDoc = {
      ...SAMPLE,
      nodesById: { ...SAMPLE.nodesById, 2: { ...PRICES, doc } },
    } as ExplainedDagboard;
    const prompt = explainDagboardPrompt(withDoc);
    expect(prompt).toContain(`  Docstring: ${'x'.repeat(DOC_LIMIT - 1)}...\n`);
    expect(prompt).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });

  it('says none for what an empty dagboard lacks', () => {
    const empty = {
      dashboard: { id: 'new', description: '', tabIds: [] },
      tabsById: {},
      outputPanelsById: {},
      nodesById: {},
      edges: [],
    } as unknown as ExplainedDagboard;
    expect(explainDagboardPrompt(empty)).toBe(
      [
        'Explain this dagboard to someone who opens it for the first time: what it does, and how to use its inputs. Keep it short, and name the inputs as the dagboard does.',
        '',
        'Dagboard: new',
        'Description: none',
        '',
        'Inputs:',
        '- none',
        '',
        'Logic Bricks, which compute:',
        '- none',
        '',
        'Viz Bricks, which show the results:',
        '- none',
        '',
        'Wires, from an output to an input:',
        '- none',
      ].join('\n')
    );
  });
});
