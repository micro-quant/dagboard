// The assistant's own Input and Viz Bricks on the release, with the fake vendor: asked
// beside a new dagboard, it makes a Viz Brick and an Input Brick from the Input and Viz Bricks
// instructions' examples, after the SDK's code they give, a Logic Brick between them, and the
// dagboard, which the panel opens once its lines say what it made. The Viz Brick draws its bars in
// its frame, and a number typed in the Input Brick's frame reaches the Logic Brick, whose bars it
// draws again. The Viz Brick picker lists it as made with the assistant, and its Ask the assistant
// row asks for another in the panel. The fixtures check that no request leaves the origin.
import { createWidgets } from '@microquant/contracts/ai';
import { ANSWER, fakeVendor, type Block } from './conversion.ts';
import { expect, test } from './fixtures.ts';
import { setUpKeyFromPanel } from './helpers.ts';

const DAGBOARD = 'Counted bars';
const DAGBOARD_ID = `mq.dagboard.Dagboard/_root/_private/${DAGBOARD}`;

// The instructions' code blocks, in order: the SDK's, then each example's script and stylesheet
const [SDK, INPUT_JS, INPUT_CSS, VIZ_JS, VIZ_CSS] = [...createWidgets.instructions[0]!.markdown.join('\n').matchAll(/```(?:js|css)\n([\s\S]*?)```/g)].map(([, code]) => code!);

const slot = (type: string, container: string, defaultJson: string | null = null) => ({ name: '', label: null, type, container, default_json: defaultJson });

const VIZ = {
  kind: 'visualization', type: 'Sales Bars', description: 'A bar chart of a list of numbers.', inputs: [slot('float', 'array')], outputs: [],
  settings: [], layout: { w: 6, h: 4 }, script: `${SDK}\n${VIZ_JS}`, stylesheet: VIZ_CSS,
};
const INPUT = {
  kind: 'input', type: 'Count Field', description: 'A number field.', inputs: [], outputs: [slot('float', 'scalar', '3')],
  settings: [], layout: null, script: `${SDK}\n${INPUT_JS}`, stylesheet: INPUT_CSS,
};

const BARS = `"""The bars of a count."""


def handle(count: float) -> list[float]:
    """Counts up to count.

    Args:
        count: How many bars.

    Returns:
        1, 2 and on, up to count.
    """
    return [float(i + 1) for i in range(int(count))]


input_fixtures = {"count": 3.0}
`;

const FLOAT = { scalar: 'FLOAT' };
const FLOATS = { series: { values: 'FLOAT', container: 'LIST', index: [] } };
// The Count Field, 1, into the brick, 2, whose bars the Sales Bars, 3, draw
const DAGBOARD_JSON = JSON.stringify({
  dag: {
    nodes: {
      1: { widget: { inputs: [], outputs: [{ name: '', spec: { dataType: FLOAT } }] } },
      2: {
        function: {
          functionId: '_private/count_bars',
          inputs: [{ name: 'count', spec: { dataType: FLOAT } }],
          outputs: [{ name: '', spec: { dataType: FLOATS } }],
        },
      },
      3: { widget: { inputs: [{ name: '', spec: { dataType: FLOATS } }], outputs: [] } },
    },
    arcs: [
      { source: { nodeId: 1, slotKey: '' }, target: { nodeId: 2, slotKey: 'count' } },
      { source: { nodeId: 2, slotKey: '' }, target: { nodeId: 3, slotKey: '' } },
    ],
  },
  inputPanel: { inputWidgets: [{ widget: { id: 1, widgetSubtype: 'Count Field', label: 'Count' } }] },
  defaultValues: { 1: { items: [{ name: '', value: { scalar: { float: 3 } } }] } },
  tabs: [{ name: DAGBOARD, outputPanels: [{ title: 'Bars', visualizationWidgets: [{ widget: { id: 3, widgetSubtype: 'Sales Bars', label: 'Bars' } }] }] }],
});

let calls = 0;
const call = (...tools: [name: string, input: unknown][]): Block[] =>
  tools.map(([name, input]) => ({ type: 'tool_use', id: `toolu_widgets_${++calls}`, name, input }));

const MADE = 'I made the Sales Bars chart and the Count Field, with a brick between them.';
const SCRIPT: readonly Block[][] = [
  call(['validate_widget', VIZ], ['validate_widget', INPUT]),
  call(['create_widget', VIZ], ['create_widget', INPUT]),
  call(['create_function', { name: 'count_bars', code: BARS, runtime: '_root.lib/pyodide' }]),
  call(['save_dagboard', { resource_id: DAGBOARD_ID, dagboard_json: DAGBOARD_JSON }]),
  [{ type: 'text', text: MADE }],
];

test("the assistant's Viz Brick draws in its frame, and its Input Brick's value reaches a Logic Brick", async ({ page, browserName }) => {
  // The assistant's calls come from the monoserver's worker, which Playwright's WebKit doesn't route
  test.skip(browserName === 'webkit', "WebKit's assistant would call the real vendor");
  const { bodies } = await fakeVendor(page, SCRIPT);
  await setUpKeyFromPanel(page);
  const question = page.getByRole('textbox', { name: 'Ask the assistant' });
  await question.fill('Chart a count as bars');
  await question.press('Enter');

  // What it made, each once, and the dagboard, which the panel opens
  const panel = page.getByRole('complementary').filter({ has: page.getByRole('heading', { name: 'Assistant' }) });
  await expect(panel.getByTestId('assistant-answer').getByText(MADE)).toBeVisible();
  await expect(panel.getByTestId('assistant-operations').getByRole('listitem')).toHaveText([
    'Created the Viz Brick Sales Bars', 'Created the Input Brick Count Field', 'Created the Logic Brick count_bars', `Saved the dagboard ${DAGBOARD}`,
  ]);
  await expect(page).toHaveURL(/\/dagboards\/Counted%20bars/);
  // The model had the feature's tools and every check passed
  const first = JSON.parse(bodies[0]!) as { tools: { name: string }[]; system: unknown };
  expect(first.tools.map(({ name }) => name)).toEqual(expect.arrayContaining(['create_widget', 'validate_widget', 'get_widget']));
  for (const body of bodies.slice(1)) {
    expect(body).not.toContain('"is_error":true');
  }

  // The Viz Brick's bars, one per count, in its frame
  const bars = page.frameLocator('iframe[title="Sales Bars"]').locator('svg rect');
  await expect(bars).toHaveCount(3);
  // A new count, typed in the Input Brick's frame, reaches the brick, whose bars the chart draws
  const field = page.frameLocator('iframe[title="Count Field"]').getByRole('spinbutton', { name: 'Count' });
  await expect(field).toHaveValue('3');
  await field.fill('5');
  await expect(bars).toHaveCount(5);

  // The Viz Brick picker lists it as made with the assistant, and asks it for another
  await page.locator('[data-tour="dagboard-toolbar-edit"]').click();
  await expect(page.locator('[data-tour="dagboard-toolbar-edit"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-tour="dagboard-add-floating"]').click();
  await page.locator('[data-tour="dagboard-add-viz"]').click();
  await expect(page.locator('[data-tour="input-widget-card-sales-bars"]').getByTestId('widget-source')).toHaveText('Made with the assistant');
  await page.getByTestId('ask-for-widget-input').fill('A pie chart of the counts');
  await page.getByTestId('ask-for-widget-submit').click();
  await expect(page.getByTestId('ask-for-widget')).toHaveCount(0);
  await expect(panel).toContainText('Make a new Viz Brick for this dagboard with create_widget: A pie chart of the counts');
  await expect(panel.getByTestId('assistant-answer').getByText(ANSWER)).toBeVisible();
});
