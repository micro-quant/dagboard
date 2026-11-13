// The create_widgets feature's operations, with which the assistant makes the user's own
// Input and Viz Bricks: create_widget, validate_widget and get_widget. They call the router's
// Widgets methods, which make, check and read the workspace's own widgets (widgets/created.ts),
// and take and give a widget as the operations' arguments have it: its slots' and settings' values
// as JSON text, and null for what it hasn't, which the model's strict schemas need.

import type { JsonValue } from '@bufbuild/protobuf';
import type { CreateWidgetsOperationName } from '@microquant/contracts/ai';
import {
  CREATE_WIDGET, GET_WIDGET, VALIDATE_WIDGET, type CreateWidgetResponse, type InstalledWidget, type ValidateWidgetResponse, type WidgetDraft,
} from '@microquant/contracts/widget-packages';
import type { ManifestSetting, ManifestSlot, WidgetPackage } from '@microquant/contracts/widgets';
import { packageDraft } from '../widgets/created.ts';
import type { OperationResult } from './operations.ts';
import { messageOf } from '../errors.ts';

type Args = Record<string, unknown>;
/** Calls one of the router's Widgets methods. */
type WidgetsCall = (method: string, body: unknown) => Promise<unknown>;
type Run = (args: Args, widgets: WidgetsCall) => Promise<OperationResult>;

/** The operation an answer made with create_widget: its kind and type, `<kind>/<type>`, which the panel shows. */
const createdWidgetId = (kind: string, type: string): string => `${kind}/${type}`;

export const WIDGET_RUNS: Record<CreateWidgetsOperationName, Run> = {
  create_widget: async (args, widgets) => {
    const draft = checkedDraft(args, "the widget can't be made");
    const { widget, changed } = (await widgets(CREATE_WIDGET, draft)) as CreateWidgetResponse;
    const { name, version } = widget.record;
    return {
      output: JSON.stringify({ status: changed ? 'changed' : 'created', type: draft.type, kind: draft.kind, package: { name, version } }),
      operation: { type: 'create_widget', id: createdWidgetId(draft.kind, draft.type) },
    };
  },

  validate_widget: async (args, widgets) => {
    const { draft, problems } = draftOfArguments(args);
    if (problems.length === 0) {
      problems.push(...((await widgets(VALIDATE_WIDGET, draft)) as ValidateWidgetResponse).problems);
    }
    if (problems.length > 0) {
      throw new Error(`the widget has problems: ${problems.join('; ')}`);
    }
    return { output: JSON.stringify({ status: 'valid', type: draft.type, kind: draft.kind }) };
  },

  get_widget: async (args, widgets) => {
    const { type } = args;
    if (typeof type !== 'string' || type === '') {
      throw new Error("type must be an installed widget's type");
    }
    const { record, pkg, problem } = (await widgets(GET_WIDGET, { type })) as InstalledWidget;
    if (pkg === undefined) {
      throw new Error(`${record.name} can't be read: ${problem ?? 'its package failed its check'}`);
    }
    return { output: JSON.stringify({ ...widgetArguments(pkg), package: { name: record.name, version: record.version, own: record.own === true } }) };
  },
};

/**
 * The draft that create_widget's arguments give, and every way they don't give one: a field of
 * the wrong type, or a value that isn't JSON. The widget's own problems are the router's to find.
 */
function draftOfArguments(args: Args): { draft: WidgetDraft; problems: string[] } {
  const problems: string[] = [];
  const text = (value: unknown, name: string): string => {
    if (typeof value !== 'string') {
      problems.push(`${name} must be a string`);
      return '';
    }
    return value;
  };
  const optional = (value: unknown, name: string): string | undefined => (value === null || value === undefined ? undefined : text(value, name));
  const json = (value: unknown, name: string): { value?: unknown } => {
    const source = optional(value, name);
    if (source === undefined) {
      return {};
    }
    try {
      return { value: JSON.parse(source) as unknown };
    } catch (err) {
      problems.push(`${name} isn't JSON: ${messageOf(err)}`);
      return {};
    }
  };
  const list = (value: unknown, name: string): Args[] => {
    if (!Array.isArray(value) || value.some((item) => item === null || typeof item !== 'object' || Array.isArray(item))) {
      problems.push(`${name} must be a list of objects`);
      return [];
    }
    return value as Args[];
  };
  const slots = (value: unknown, name: string): ManifestSlot[] =>
    list(value, name).map((slot, i) => {
      const at = `${name}[${i}]`;
      const label = optional(slot.label, `${at}.label`);
      const fallback = json(slot.default_json, `${at}.default_json`);
      return {
        name: text(slot.name, `${at}.name`),
        ...(label !== undefined && { label }),
        type: text(slot.type, `${at}.type`),
        container: text(slot.container, `${at}.container`),
        ...('value' in fallback && { defaultValue: fallback.value }),
      };
    });
  const settings = list(args.settings, 'settings').map((setting, i): ManifestSetting => {
    const at = `settings[${i}]`;
    const label = optional(setting.label, `${at}.label`);
    const value = json(setting.value_json, `${at}.value_json`);
    const description = optional(setting.description, `${at}.description`);
    const options = setting.options === null || setting.options === undefined ? undefined : setting.options;
    if (options !== undefined && (!Array.isArray(options) || options.some((option) => typeof option !== 'string'))) {
      problems.push(`${at}.options must be a list of strings, or null`);
    }
    return {
      name: text(setting.name, `${at}.name`),
      ...(label !== undefined && { label }),
      type: text(setting.type, `${at}.type`),
      container: text(setting.container, `${at}.container`),
      ...('value' in value && { value: value.value }),
      ...(Array.isArray(options) && { options }),
      ...(description !== undefined && { info: { description } }),
    };
  });
  const { kind, layout } = args;
  if (kind !== 'input' && kind !== 'visualization') {
    problems.push('kind must be "input" or "visualization"');
  }
  const size = layout as { w?: unknown; h?: unknown } | null | undefined;
  if (size !== null && size !== undefined && (typeof size !== 'object' || !Number.isInteger(size.w) || !Number.isInteger(size.h))) {
    problems.push('layout must be {w, h}, whole numbers of columns and rows, or null');
  }
  const stylesheet = optional(args.stylesheet, 'stylesheet');
  const draft: WidgetDraft = {
    kind: kind === 'input' ? 'input' : 'visualization',
    type: text(args.type, 'type'),
    description: text(args.description, 'description'),
    inputs: slots(args.inputs, 'inputs'),
    outputs: slots(args.outputs, 'outputs'),
    settings,
    ...(size !== null && size !== undefined && typeof size === 'object' && { layout: { w: Number(size.w), h: Number(size.h) } }),
    script: text(args.script, 'script'),
    ...(stylesheet !== undefined && { stylesheet }),
  };
  return { draft, problems };
}

/** create_widget's arguments for a package's widget, as get_widget gives them. */
function widgetArguments(pkg: WidgetPackage): Record<string, JsonValue> {
  const { kind, type, description, inputs, outputs, settings, layout, script, stylesheet } = packageDraft(pkg);
  const asJson = (value: unknown): string | null => (value === undefined ? null : JSON.stringify(value));
  const slot = ({ name, label, type: slotType, container, defaultValue }: ManifestSlot): JsonValue => ({
    name, label: label ?? null, type: slotType, container, default_json: asJson(defaultValue),
  });
  return {
    kind,
    type,
    description,
    inputs: inputs.map(slot),
    outputs: outputs.map(slot),
    settings: settings.map(({ name, label, type: settingType, container, value, options, info }) => ({
      name,
      label: label ?? null,
      type: settingType,
      container,
      value_json: asJson(value),
      // A select's values, of its options with labels too
      options: Array.isArray(options) ? options.flatMap((option: unknown) => optionValues(option)) : null,
      description: info?.description ?? null,
    })),
    layout: layout === undefined ? null : layout,
    script,
    stylesheet: stylesheet ?? null,
  };
}

// The values of a select's option: itself, a labelled option's value, or a group's
function optionValues(option: unknown): string[] {
  if (typeof option === 'string') {
    return [option];
  }
  const { value, items } = (option ?? {}) as { value?: unknown; items?: unknown };
  if (typeof value === 'string') {
    return [value];
  }
  return Array.isArray(items) ? items.flatMap(optionValues) : [];
}

// The draft of create_widget's arguments, or an Error with every problem, for the model
function checkedDraft(args: Args, what: string): WidgetDraft {
  const { draft, problems } = draftOfArguments(args);
  if (problems.length > 0) {
    throw new Error(`${what}: ${problems.join('; ')}`);
  }
  return draft;
}
