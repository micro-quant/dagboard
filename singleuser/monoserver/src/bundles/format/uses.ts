// What a dagboard uses, which a bundle of chosen dagboards takes with them: the bricks its function
// nodes name, and the types of the widgets in its panels.

import type { Dagboard, InputPanel, OutputPanel } from '@microquant/contracts/shared/dagboard';

/** The brick ids a dagboard's function nodes name. */
export function bricksOf(dagboard: Dagboard): string[] {
  const ids = new Set<string>();
  for (const node of Object.values(dagboard.dag?.nodes ?? {})) {
    if (node.union.case === 'function') {
      ids.add(node.union.value.functionId);
    }
  }
  return [...ids];
}

/** The types of the widgets in every panel of a dagboard, its tabs', output panels' and modals' included, such as `Line Chart`. */
export function widgetTypesOf(dagboard: Dagboard): string[] {
  const types = new Set<string>();
  const inputs = (panel: InputPanel | undefined) => panel?.inputWidgets.forEach(({ widget }) => widget && types.add(widget.widgetSubtype));
  const outputs = (panel: OutputPanel) => {
    inputs(panel.inputPanel);
    panel.visualizationWidgets.forEach(({ widget, inputPanel }) => {
      if (widget) {
        types.add(widget.widgetSubtype);
      }
      inputs(inputPanel);
    });
  };
  inputs(dagboard.inputPanel);
  dagboard.tabs.forEach((tab) => {
    inputs(tab.inputPanel);
    tab.outputPanels.forEach(outputs);
  });
  dagboard.modals.forEach(outputs);
  types.delete('');
  return [...types];
}
