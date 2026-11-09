// The date pickers that use the current date: a file leaves their default value out, and reading
// a file gives them today.
import type { DagboardJson, WidgetJson } from '../../shared/ts/dagboard_pb.ts';

/**
 * Gives each date picker that uses the current date today as its default value, in place. Today is
 * the day in the device's time zone, as a date picker carries a day: its start in UTC. The picker
 * moves it to the chosen time zone's day when it's shown.
 */
export function setTodaysDates(dagboard: DagboardJson, now: Date): void {
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())).toISOString().replace('.000Z', 'Z');
  for (const widget of inputWidgets(dagboard)) {
    if (!followsToday(widget)) continue;
    dagboard.defaultValues ??= {};
    dagboard.defaultValues[widget.id ?? 0] ??= { items: [{ value: { scalar: { timestamp: today } } }] };
  }
}

/**
 * A date picker set to use the current date, whose value the app sets to today whenever it opens
 * the dagboard: its default value is the day the dagboard was last saved, so a file leaves it out.
 */
export function followsToday(widget: WidgetJson): boolean {
  return widget.widgetSubtype === 'Date Picker' && widget.jsonSettings?.['Use Current Date'] === true;
}

/** The input widgets in every panel of the dagboard. */
export function inputWidgets(dagboard: DagboardJson): WidgetJson[] {
  const outputPanels = [...(dagboard.tabs ?? []).flatMap((tab) => tab.outputPanels ?? []), ...(dagboard.modals ?? [])];
  const panels = [
    dagboard.inputPanel,
    ...(dagboard.tabs ?? []).map((tab) => tab.inputPanel),
    ...outputPanels.map((panel) => panel.inputPanel),
    ...outputPanels.flatMap((panel) => (panel.visualizationWidgets ?? []).map((widget) => widget.inputPanel)),
  ];
  return panels.flatMap((panel) => (panel?.inputWidgets ?? []).flatMap((input) => (input.widget ? [input.widget] : [])));
}
