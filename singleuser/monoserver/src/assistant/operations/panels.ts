// The check of a dagboard's panels that validate_dagboard and save_dagboard run before the
// dagboard's dag is validated.

import type { Widget } from '@microquant/contracts/ai';
import type { Dagboard, InputPanel, OutputPanel, Widget as PanelWidget } from '@microquant/contracts/shared/dagboard';

// The panels' widget entries, which the app reads before it shows the dagboard: each names its
// widget, whose id is a widget node's, once, and a widget of its kind, spelled as `widgets`, the
// catalogue, spells it. A field the model misnames is dropped as it's read, so an entry it wrote
// flat, without its widget, is empty here, and the app couldn't open it. A node in two entries shows
// twice, or, as both an input and a visualization, in one place only; a subtype of the other kind,
// or spelled otherwise, shows as a widget the app doesn't have, as one the catalogue doesn't know
// does, which a dagboard made elsewhere can hold. And the app adds the widgets the user adds to a tab.
export function checkPanels(dagboard: Dagboard, widgets: readonly Widget[]): void {
  const nodes = dagboard.dag?.nodes ?? {};
  const problems: string[] = [];
  const placed = new Map<number, string>();
  const check = (widget: PanelWidget | undefined, where: string, kind: Widget['kind']) => {
    if (widget === undefined) {
      problems.push(`${where} has no widget`);
      return;
    }
    if (nodes[widget.id]?.union.case !== 'widget') {
      problems.push(`${where}'s widget ${widget.id} is no widget node of the dag`);
      return;
    }
    const first = placed.get(widget.id);
    if (first !== undefined) {
      problems.push(`${where}'s widget ${widget.id} is ${first}'s too: a widget node shows in one entry, so give it its own node`);
    }
    placed.set(widget.id, first ?? where);
    const subtype = widget.widgetSubtype;
    if (subtype === '') {
      problems.push(`${where}'s widget ${widget.id} has no widgetSubtype`);
    } else if (!widgets.some((w) => w.kind === kind && w.subType === subtype)) {
      const spelled = widgets.find((w) => w.kind === kind && looseName(w.subType) === looseName(subtype));
      if (spelled !== undefined) {
        problems.push(`${where}'s widgetSubtype ${JSON.stringify(subtype)} is spelled ${JSON.stringify(spelled.subType)}`);
      } else if (widgets.some((w) => w.subType === subtype)) {
        problems.push(`${where}'s widgetSubtype ${JSON.stringify(subtype)} isn't ${kind === 'input' ? 'an input' : 'a visualization'} widget, so it goes in ${kind === 'input' ? 'visualizationWidgets' : 'an input panel'}`);
      }
    }
  };
  const panel = (inputPanel: InputPanel | undefined, where: string) =>
    inputPanel?.inputWidgets.forEach(({ widget }, i) => check(widget, `${where}.inputWidgets[${i}]`, 'input'));
  const outputPanel = (output: OutputPanel, where: string) => {
    panel(output.inputPanel, `${where}.inputPanel`);
    output.visualizationWidgets.forEach(({ widget, inputPanel }, i) => {
      check(widget, `${where}.visualizationWidgets[${i}]`, 'visualization');
      panel(inputPanel, `${where}.visualizationWidgets[${i}].inputPanel`);
    });
  };
  panel(dagboard.inputPanel, 'inputPanel');
  dagboard.tabs.forEach((tab, t) => {
    panel(tab.inputPanel, `tabs[${t}].inputPanel`);
    tab.outputPanels.forEach((output, o) => outputPanel(output, `tabs[${t}].outputPanels[${o}]`));
  });
  dagboard.modals.forEach((output, m) => outputPanel(output, `modals[${m}]`));
  if (dagboard.tabs.length === 0) {
    problems.push('the dagboard has no tab: give it at least one, with an output panel, where the app adds the widgets the user adds');
  }
  if (problems.length > 0) {
    throw new Error(
      `the dagboard's panels don't name their widgets: ${problems.join('; ')}. ` +
        'Write each entry as {"widget": {"id": <its widget node\'s id>, "widgetSubtype": ..., "label": ..., "jsonSettings": ...}}, ' +
        'and a visualization widget\'s layoutByLayoutmode beside its widget',
    );
  }
}

// A widget's name without case or spaces, which tells a misspelt subtype
const looseName = (name: string): string => name.replace(/\s+/g, '').toLowerCase();
