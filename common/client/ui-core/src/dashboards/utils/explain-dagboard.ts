// "Explain this dagboard": the question the assistant is asked, built from the dagboard
// alone: its title and description, its inputs, its bricks with their docstrings, what shows the
// results, and how they're wired. It holds no input's value and no result.
import type {
  DashboardWrapper,
  NodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';

import { BRICK_NAMES } from './brick-names.ts';

/** A docstring's longest part in the question, so a long one doesn't crowd out the rest. */
export const DOC_LIMIT = 1500;

/** The parts of a dagboard the question describes. */
export type ExplainedDagboard = Pick<
  DashboardWrapper,
  'dashboard' | 'tabsById' | 'outputPanelsById' | 'nodesById' | 'edges'
>;

/**
 * The question that asks the assistant what `dagboard` does and how to use its inputs.
 *
 * @param docs each brick's docstring by its function id, as the function catalogue has it, else the node's own
 */
export function explainDagboardPrompt(
  dagboard: ExplainedDagboard,
  docs: Record<string, string | undefined> = {}
): string {
  const { dashboard, nodesById, edges } = dagboard;
  const nodes = Object.entries(nodesById)
    .map(([id, node]) => [Number(id), node] as const)
    .sort(([a], [b]) => a - b);
  const nameOf = (nodeId: number) => {
    const node = nodesById[nodeId];
    return node ? nodeName(node) : `node ${nodeId}`;
  };
  const places = vizPlaces(dagboard);

  const inputs = nodes.flatMap(([, node]) =>
    node.type === 'inpWidget'
      ? [`- ${nodeName(node)} (${node.subType})${outputsOf(node)}`]
      : []
  );
  const bricks = nodes.flatMap(([, node]) => {
    if (node.type !== 'function') return [];
    const doc = (docs[node.functionId] || node.doc || '').trim();
    return [
      `- ${nodeName(node)}`,
      `  Docstring: ${doc ? indent(clip(doc)) : 'none'}`,
      `  Inputs: ${variables(node.inputs)}`,
      `  Outputs: ${variables(node.outputs)}`,
    ];
  });
  const results = nodes.flatMap(([id, node]) =>
    node.type === 'vizWidget'
      ? [`- ${nodeName(node)} (${node.subType})${places[id] ?? ''}`]
      : []
  );
  const wires = edges.map(
    ({ sourceNodeId, sourceVariableName, targetNodeId, targetVariableName }) =>
      `- ${slot(nameOf(sourceNodeId), sourceVariableName)} -> ${slot(nameOf(targetNodeId), targetVariableName)}`
  );

  return [
    'Explain this dagboard to someone who opens it for the first time: what it does, and how to use its inputs. Keep it short, and name the inputs as the dagboard does.',
    '',
    `Dagboard: ${dashboard.id}`,
    `Description: ${dashboard.description.trim() || 'none'}`,
    '',
    section('Inputs', inputs),
    section('Logic Bricks, which compute', bricks),
    section('Viz Bricks, which show the results', results),
    section('Wires, from an output to an input', wires),
  ]
    .join('\n')
    .trimEnd();
}

const nodeName = (node: NodeType): string =>
  node.type === 'function'
    ? `${BRICK_NAMES.function} ${node.functionId}`
    : `${BRICK_NAMES[node.type]} "${node.label}"`;

const section = (title: string, lines: string[]): string =>
  `${title}:\n${lines.length > 0 ? lines.join('\n') : '- none'}\n`;

const slot = (node: string, variable: string): string =>
  variable ? `${node}, ${variable}` : node;

// What an input brick gives, when its output has a type
const outputsOf = (node: NodeType): string => {
  const given = node.outputs.map(typeOf).filter((type) => type !== 'unknown');
  return given.length > 0 ? `, which gives ${given.join(' and ')}` : '';
};

const variables = (vars: NamedVariable[]): string =>
  vars.length > 0
    ? vars
        .map(
          ({ name, label, ...v }) =>
            `${label || name || 'value'} (${typeOf(v)})`
        )
        .join(', ')
    : 'none';

// A variable's type as Python names it in the brick's hints: a scalar's type, or its container
const typeOf = ({
  type,
  container,
}: Pick<NamedVariable, 'type' | 'container'>): string =>
  container === 'scalar'
    ? type
    : type === 'unknown'
      ? container
      : `${container} of ${type}`;

// Cut between whole characters: the first half of an emoji's UTF-16 pair alone isn't Unicode text,
// and the AI vendor's API refuses a request that holds one
const clip = (text: string): string =>
  text.length > DOC_LIMIT
    ? `${text
        .slice(0, DOC_LIMIT)
        .replace(/[\uD800-\uDBFF]$/u, '')
        .trimEnd()}...`
    : text;

// A docstring's lines after its first, under the brick's
const indent = (text: string): string =>
  text
    .split('\n')
    .map((line, i) => (i > 0 && line.trim() ? `    ${line}` : line.trimEnd()))
    .join('\n');

// Where each viz brick is: its tab and its panel, when they have names
function vizPlaces({
  dashboard,
  tabsById,
  outputPanelsById,
}: ExplainedDagboard): Record<number, string> {
  const places: Record<number, string> = {};
  for (const tabId of dashboard.tabIds) {
    const tab = tabsById[tabId];
    for (const panelId of tab?.outputPanelIds ?? []) {
      const panel = outputPanelsById[panelId];
      const where = [
        tab?.name && `tab "${tab.name}"`,
        panel?.title && `panel "${panel.title}"`,
      ].filter(Boolean);
      for (const vizId of panel?.vizWidgetIds ?? []) {
        places[vizId] = where.length > 0 ? `, in ${where.join(', ')}` : '';
      }
    }
  }
  return places;
}
